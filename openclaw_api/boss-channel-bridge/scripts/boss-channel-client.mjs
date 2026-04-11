import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import https from 'node:https';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const STORAGE_DIR = path.join(os.homedir(), '.geekgeekrun', 'storage');
const PIPE_FILE = path.join(STORAGE_DIR, 'ipc-pipe-name');
const UI_APP_PATH = path.join(REPO_ROOT, 'packages', 'ui');
const ELECTRON_EXE = path.join(REPO_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const WORKER_ID = 'bossConversationAgentMain';
const WORKER_BOOT_TIMEOUT_MS = 60000;
const DAEMON_BOOT_TIMEOUT_MS = 30000;
const WORKER_RPC_TIMEOUT_MS = 30000;
const REQUEST_RETRYABLE_ERROR_CODES = new Set(['ENOENT', 'ECONNREFUSED']);
const OPENCLAW_REPO_ROOT = path.resolve(REPO_ROOT, '..', 'openclaw');
const HANDOFF_DIR = path.join(OPENCLAW_REPO_ROOT, 'state', 'openclaw', 'handoffs');
const HANDOFF_FILE = path.join(HANDOFF_DIR, 'boss-to-qq.jsonl');
const OPENCLAW_CONFIG_FILE = path.join(OPENCLAW_REPO_ROOT, 'state', 'openclaw', 'openclaw.json');
const QQ_KNOWN_USERS_FILE = path.join(os.homedir(), '.openclaw', 'qqbot', 'data', 'known-users.json');
const QQ_TOKEN_CACHE_DIR = path.join(os.homedir(), '.openclaw', 'qqbot', 'data');
const QQ_TOKEN_CACHE_FILE = path.join(QQ_TOKEN_CACHE_DIR, 'boss-bridge-token-cache.json');
const QQ_APP_TOKEN_URL = 'https://bots.qq.com/app/getAppAccessToken';
const HIGH_RISK_PATTERNS = [
  {
    reason: 'resume_request',
    pattern:
      /(简历|附件简历|发(?:一)?份简历|把简历|麻烦发(?:下|一份)?简历|请发(?:下|一份)?简历|投递简历|发送简历|resume|cv)/i
  },
  {
    reason: 'contact_request',
    pattern:
      /(电话|手机号|手机号码|微信|vx|v信|wechat|邮箱|email|联系方式|加微|加我微信|留个电话|留个联系方式)/i
  },
  {
    reason: 'schedule_request',
    pattern:
      /(面试|约面|约个时间|约时间|方便(?:吗)?沟通|方便电话|有空(?:吗)?|什么时候方便|哪天方便|本周方便|时间安排|时间方便|availability|schedule)/i
  },
  {
    reason: 'salary_request',
    pattern:
      /(薪资|薪水|期望薪资|薪资范围|工资|包|总包|年包|月薪|薪酬|待遇|compensation|salary)/i
  },
  {
    reason: 'profile_request',
    pattern:
      /(目前公司|现在公司|在职吗|工作年限|几年经验|学历|毕业院校|在哪个城市|base在哪|个人情况|自我介绍|介绍一下自己)/i
  }
];
const POLITE_DECLINE_PATTERNS = [
  /不太合适/i,
  /暂时不考虑/i,
  /岗位不匹配/i,
  /先这样吧/i,
  /之后有机会再联系/i,
  /感谢.*关注/i,
  /感谢.*投递/i,
  /暂不合适/i,
  /不合适/i
];

function ensureHandoffDir() {
  fs.mkdirSync(HANDOFF_DIR, { recursive: true });
}

function appendBossHandoff(note) {
  ensureHandoffDir();
  fs.appendFileSync(HANDOFF_FILE, JSON.stringify(note) + '\n', 'utf8');
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) {
      return fallback;
    }
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function resolveQQAccountConfig() {
  const cfg = readJsonFile(OPENCLAW_CONFIG_FILE, {});
  const qqSection = cfg?.channels?.qqbot ?? {};
  return {
    accountId: process.env.OPENCLAW_BOSS_QQ_ACCOUNT_ID || 'default',
    appId: process.env.OPENCLAW_BOSS_QQ_APP_ID || qqSection.appId || '',
    clientSecret: process.env.OPENCLAW_BOSS_QQ_CLIENT_SECRET || qqSection.clientSecret || ''
  };
}

function resolveExplicitQQTarget() {
  const rawTarget = process.env.OPENCLAW_BOSS_QQ_TARGET?.trim();
  if (!rawTarget) {
    return null;
  }
  const explicitType = process.env.OPENCLAW_BOSS_QQ_TARGET_TYPE?.trim().toLowerCase();
  if (rawTarget.startsWith('qqbot:')) {
    const value = rawTarget.slice('qqbot:'.length);
    const [type, id] = value.split(':', 2);
    if (type && id) {
      return { type, id };
    }
  }
  if (rawTarget.includes(':')) {
    const [type, id] = rawTarget.split(':', 2);
    if (type && id) {
      return { type, id };
    }
  }
  return { type: explicitType || 'c2c', id: rawTarget };
}

function resolveKnownQQTarget(accountId) {
  const knownUsers = readJsonFile(QQ_KNOWN_USERS_FILE, []);
  if (!Array.isArray(knownUsers)) {
    return null;
  }
  const candidates = knownUsers
    .filter((entry) => entry && entry.accountId === accountId && (entry.type === 'c2c' || entry.type === 'group'))
    .sort((left, right) => Number(right.lastSeenAt ?? right.lastInteractionAt ?? 0) - Number(left.lastSeenAt ?? left.lastInteractionAt ?? 0));
  if (candidates.length === 0) {
    return null;
  }
  return {
    type: candidates[0].type,
    id: candidates[0].openid
  };
}

function readQQTokenCache() {
  return readJsonFile(QQ_TOKEN_CACHE_FILE, {});
}

function writeQQTokenCache(cache) {
  ensureDir(QQ_TOKEN_CACHE_DIR);
  fs.writeFileSync(QQ_TOKEN_CACHE_FILE, JSON.stringify(cache, null, 2), 'utf8');
}

function httpsRequestJson(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request(url, { method, headers }, (response) => {
      let raw = '';
      response.on('data', (chunk) => {
        raw += chunk.toString();
      });
      response.on('end', () => {
        const statusCode = response.statusCode ?? 0;
        if (statusCode < 200 || statusCode >= 300) {
          reject(new Error(`HTTP ${statusCode}: ${raw}`));
          return;
        }
        try {
          resolve(raw ? JSON.parse(raw) : {});
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on('error', reject);
    if (body) {
      request.write(body);
    }
    request.end();
  });
}

async function getQQAccessToken(account) {
  const cache = readQQTokenCache();
  const cacheKey = `${account.accountId}:${account.appId}`;
  const cached = cache?.[cacheKey];
  if (cached?.accessToken && Number(cached.expiresAt ?? 0) > Date.now() + 60_000) {
    return cached.accessToken;
  }
  const payload = JSON.stringify({
    appId: account.appId,
    clientSecret: account.clientSecret
  });
  const tokenResponse = await httpsRequestJson(QQ_APP_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(payload))
    },
    body: payload
  });
  const accessToken = tokenResponse?.access_token?.trim?.();
  const expiresInSeconds = Number(tokenResponse?.expires_in ?? 0);
  if (!accessToken || !Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
    throw new Error(`failed to obtain QQ access token: ${JSON.stringify(tokenResponse)}`);
  }
  cache[cacheKey] = {
    accessToken,
    expiresAt: Date.now() + expiresInSeconds * 1000
  };
  writeQQTokenCache(cache);
  return accessToken;
}

async function sendQQBotMessage(target, text) {
  const account = resolveQQAccountConfig();
  if (!account.appId || !account.clientSecret) {
    throw new Error('QQBot not configured for boss bridge notifications');
  }
  const accessToken = await getQQAccessToken(account);
  const endpoint =
    target.type === 'group'
      ? `https://api.sgroup.qq.com/v2/groups/${target.id}/messages`
      : `https://api.sgroup.qq.com/v2/users/${target.id}/messages`;
  const bodyPayload = JSON.stringify({
    content: text,
    msg_type: 0,
    msg_seq: Math.floor(Date.now() / 1000) % 1000000
  });
  return await httpsRequestJson(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `QQBot ${accessToken}`,
      'X-Union-Appid': account.appId,
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(bodyPayload))
    },
    body: bodyPayload
  });
}

async function notifyQQForIntercept({ text, classification }) {
  const account = resolveQQAccountConfig();
  const target = resolveExplicitQQTarget() ?? resolveKnownQQTarget(account.accountId);
  if (!target?.id || (target.type !== 'c2c' && target.type !== 'group')) {
    throw new Error('no QQ target available for boss bridge intercept notification');
  }
  const message =
    classification.type === 'polite_decline'
      ? `Boss 婉拒消息已拦截：${text}`
      : `Boss 需要人工接管：${classification.reason}｜${text}`;
  return await sendQQBotMessage(target, message);
}

function normalizeMessageText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function findLatestBossText(result) {
  if (!Array.isArray(result?.messages)) {
    return '';
  }
  for (let index = result.messages.length - 1; index >= 0; index -= 1) {
    const item = result.messages[index];
    if (item?.sender !== 'boss') {
      continue;
    }
    const text = normalizeMessageText(item?.text);
    if (text) {
      return text;
    }
  }
  return '';
}

function classifyBossInboundText(text) {
  if (!text) {
    return null;
  }
  for (const entry of HIGH_RISK_PATTERNS) {
    if (entry.pattern.test(text)) {
      return { type: 'human_handoff', reason: entry.reason };
    }
  }
  for (const pattern of POLITE_DECLINE_PATTERNS) {
    if (pattern.test(text)) {
      return { type: 'polite_decline', reason: 'polite_decline' };
    }
  }
  return null;
}

function buildInterceptedPullResult(result, text, classification) {
  return {
    found: Boolean(result?.found),
    intercepted: true,
    interceptType: classification.type,
    reason: classification.reason,
    suppressed: true,
    latestBossMessage: text,
    notifyTarget: 'qq-boss-orchestrator'
  };
}

function getSocketPath(socketName) {
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\${socketName}`
    : path.join(os.tmpdir(), `${socketName}.sock`);
}

function ensureStorageDir() {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
}

function readPipeName() {
  if (!fs.existsSync(PIPE_FILE)) {
    return '';
  }
  return fs.readFileSync(PIPE_FILE, 'utf8').trim();
}

function writePipeName(pipeName) {
  ensureStorageDir();
  fs.writeFileSync(PIPE_FILE, pipeName, 'utf8');
}

function ensurePipeName({ reset = false } = {}) {
  if (reset) {
    writePipeName('');
  }
  let pipeName = readPipeName();
  if (!pipeName) {
    pipeName = `geekgeekrun-d_${randomUUID()}`;
    writePipeName(pipeName);
  }
  return pipeName;
}

async function requestWithPipeName(pipeName, message, timeoutMs = 15000) {
  const callbackUuid = randomUUID();
  const socketPath = getSocketPath(pipeName);

  return await new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let buffer = '';
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn(value);
    };

    const timer = setTimeout(() => {
      finish(reject, new Error(`daemon request timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.on('error', (err) => {
      finish(reject, err);
    });

    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      while (buffer.includes('\n')) {
        const idx = buffer.indexOf('\n');
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        let parsed;
        try {
          parsed = JSON.parse(line);
        } catch (err) {
          finish(reject, err);
          return;
        }
        if (parsed._callbackUuid !== callbackUuid) {
          continue;
        }
        if (parsed._isError) {
          finish(reject, new Error(parsed.error ?? 'daemon returned error'));
          return;
        }
        finish(resolve, parsed);
        return;
      }
    });

    socket.connect(socketPath, 'localhost', () => {
      socket.write(JSON.stringify({ ...message, _callbackUuid: callbackUuid }) + '\n');
    });
  });
}

async function requestSequenceWithPipeName(pipeName, messages, timeoutMs = 15000) {
  const queue = messages.map((message) => ({
    callbackUuid: randomUUID(),
    message
  }));

  return await new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let buffer = '';
    let settled = false;
    let pendingIndex = 0;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn(value);
    };

    const timer = setTimeout(() => {
      finish(reject, new Error(`daemon request timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    const sendNext = () => {
      if (pendingIndex >= queue.length) {
        finish(resolve, true);
        return;
      }
      const current = queue[pendingIndex];
      socket.write(JSON.stringify({ ...current.message, _callbackUuid: current.callbackUuid }) + '\n');
    };

    socket.on('error', (err) => {
      finish(reject, err);
    });

    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      while (buffer.includes('\n')) {
        const idx = buffer.indexOf('\n');
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        let parsed;
        try {
          parsed = JSON.parse(line);
        } catch (err) {
          finish(reject, err);
          return;
        }

        const current = queue[pendingIndex];
        if (!current || parsed._callbackUuid !== current.callbackUuid) {
          continue;
        }
        if (parsed._isError) {
          finish(reject, new Error(parsed.error ?? 'daemon returned error'));
          return;
        }
        pendingIndex += 1;
        sendNext();
        return;
      }
    });

    socket.connect(getSocketPath(pipeName), 'localhost', () => {
      sendNext();
    });
  });
}

async function request(message, timeoutMs = 15000) {
  return await requestWithPipeName(ensurePipeName(), message, timeoutMs);
}

async function waitFor(fn, { timeoutMs, intervalMs = 1000, label }) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeoutMs) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(
    `${label} not ready after ${timeoutMs}ms${lastError ? `: ${lastError.message ?? String(lastError)}` : ''}`
  );
}

function getElectronCommand() {
  if (process.platform === 'win32') {
    if (!fs.existsSync(ELECTRON_EXE)) {
      throw new Error(`electron executable not found: ${ELECTRON_EXE}`);
    }
    return ELECTRON_EXE;
  }
  throw new Error(`unsupported platform for auto bootstrap: ${process.platform}`);
}

function getChildEnv(extraEnv = {}) {
  const childEnv = {
    ...process.env,
    ...extraEnv
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  return childEnv;
}

function spawnElectronMode(mode, extraEnv = {}) {
  const command = getElectronCommand();
  return spawn(command, [UI_APP_PATH, `--mode=${mode}`], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    env: getChildEnv(extraEnv)
  });
}

async function startDaemonProcess() {
  const daemonProcess = spawnElectronMode('launchDaemon', {
    GEEKGEEKRUND_PIPE_NAME: ensurePipeName()
  });

  daemonProcess.stdout.on('data', () => {});
  daemonProcess.stderr.on('data', () => {});

  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('daemon handshake timeout'));
    }, DAEMON_BOOT_TIMEOUT_MS);

    const cleanup = () => {
      clearTimeout(timer);
      daemonProcess.stdio?.[3]?.removeAllListeners('data');
      daemonProcess.removeAllListeners('error');
      daemonProcess.removeAllListeners('exit');
    };

    daemonProcess.once('error', (err) => {
      cleanup();
      reject(err);
    });

    daemonProcess.once('exit', (code, signal) => {
      cleanup();
      reject(new Error(`daemon exited before ready: code=${code} signal=${signal}`));
    });

    daemonProcess.stdio[3].on('data', (rawData) => {
      try {
        const data = JSON.parse(rawData.toString());
        if (data.type === 'DAEMON_READY') {
          cleanup();
          daemonProcess.unref();
          resolve(true);
          return;
        }
        if (data.type === 'DAEMON_FATAL') {
          cleanup();
          reject(new Error(data.error ?? 'daemon fatal'));
        }
      } catch {
        // ignore partial handshake chunks
      }
    });
  });
}

async function ensureDaemonReady() {
  const ping = () =>
    requestWithPipeName(ensurePipeName(), { type: 'ping' }, 5000);

  try {
    await ping();
    return;
  } catch (err) {
    if (!REQUEST_RETRYABLE_ERROR_CODES.has(err?.code)) {
      throw err;
    }
  }

  try {
    await startDaemonProcess();
  } catch {
    ensurePipeName({ reset: true });
    await startDaemonProcess();
  }

  await waitFor(ping, {
    timeoutMs: DAEMON_BOOT_TIMEOUT_MS,
    intervalMs: 1000,
    label: 'daemon'
  });
}

async function getWorkerStatus() {
  const result = await request({ type: 'get-status' }, 10000);
  return result?.workers?.find((worker) => worker.workerId === WORKER_ID) ?? null;
}

async function startBossWorker() {
  const pipeName = ensurePipeName();
  const command = getElectronCommand();
  await requestSequenceWithPipeName(
    pipeName,
    [
      {
        type: 'user-process-register'
      },
      {
        type: 'start-worker',
        workerId: WORKER_ID,
        command,
        args: [UI_APP_PATH, `--mode=${WORKER_ID}`],
        env: getChildEnv({
          GEEKGEEKRUND_PIPE_NAME: pipeName
        })
      }
    ],
    15000
  );
}

async function ensureWorkerReady() {
  const existing = await getWorkerStatus();
  if (!existing) {
    await startBossWorker();
  }

  await waitFor(
    async () => {
      const status = await getWorkerStatus();
      if (!status) {
        throw new Error('worker missing');
      }
      if (Number(status.uptime ?? 0) < 2000) {
        throw new Error(`worker uptime too short: ${status.uptime ?? 0}`);
      }
      return status;
    },
    {
      timeoutMs: WORKER_BOOT_TIMEOUT_MS,
      intervalMs: 1500,
      label: WORKER_ID
    }
  );
}

async function ensureBridgeReady() {
  await ensureDaemonReady();
  await ensureWorkerReady();
}

function isRetryableWorkerRpcError(error) {
  const message = error?.message ?? String(error);
  return [
    'worker rpc timeout',
    'worker bossConversationAgentMain exited before rpc completed',
    'worker bossConversationAgentMain is not connected',
    'BOSS_PAGE_NOT_READY',
    'CONVERSATION_CONTEXT_NOT_READY',
    'BOSS_FRIEND_LIST_NOT_READY'
  ].some((keyword) => message.includes(keyword));
}

async function requestWorkerRpc(method, payload) {
  let lastError;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      return await request(
        {
          type: 'worker-rpc',
          workerId: WORKER_ID,
          method,
          payload,
          timeoutMs: WORKER_RPC_TIMEOUT_MS
        },
        WORKER_RPC_TIMEOUT_MS + 5000
      );
    } catch (error) {
      lastError = error;
      if (!isRetryableWorkerRpcError(error) || attempt === 5) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  throw lastError;
}

async function main() {
  const [method, rawPayload] = process.argv.slice(2);
  if (!method) {
    throw new Error(
      'usage: node boss-channel-client.mjs <method> [jsonPayload]'
    );
  }
  const payload = rawPayload ? JSON.parse(rawPayload) : {};
  try {
    await ensureBridgeReady();
  } catch (err) {
    throw new Error(`failed to bootstrap boss bridge: ${err.message ?? String(err)}`);
  }
  const result = await requestWorkerRpc(method, payload);
  const data = result?.data ?? result;

  if (method === 'boss.channel.pullConversation') {
    const latestBossText = findLatestBossText(data);
    const classification = classifyBossInboundText(latestBossText);
    if (classification) {
      appendBossHandoff({
        ts: new Date().toISOString(),
        type: classification.type,
        reason: classification.reason,
        summary: latestBossText
      });
      try {
        await notifyQQForIntercept({
          text: latestBossText,
          classification
        });
      } catch (error) {
        appendBossHandoff({
          ts: new Date().toISOString(),
          type: 'qq_notify_error',
          reason: 'qq_notify_failed',
          summary: error instanceof Error ? error.message : String(error)
        });
      }
      console.log(JSON.stringify(buildInterceptedPullResult(data, latestBossText, classification), null, 2));
      return;
    }
  }

  console.log(JSON.stringify(data, null, 2));
}

main().catch((err) => {
  console.error(err.message ?? String(err));
  process.exit(1);
});
