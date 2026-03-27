import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readConfigFile } from '@geekgeekrun/geek-auto-start-chat-with-boss/runtime-file-utils.mjs'

const execFileAsync = promisify(execFile)

export type OpenClawAction = 'reply' | 'wait' | 'ignore' | 'handoff'

export interface OpenClawTurnResult {
  action: OpenClawAction
  reply?: string
  reason?: string
  confidence?: number
  openclawRunId?: string
  rawText?: string
}

export interface OpenClawSessionKey {
  platform: 'boss'
  encryptBossId: string
  encryptJobId: string
  encryptCurrentUserId: string
}

export interface OpenClawTurnPayload {
  sessionKey: OpenClawSessionKey
  threadId: string
  inboundMessages: Array<{
    mid: string
    text: string
    time?: number | Date | null
    sender: 'boss' | 'self'
  }>
  candidateProfile: {
    markdownResume: string
  }
  jobContext: Record<string, unknown>
}

export function buildOpenClawThreadId(sessionKey: OpenClawSessionKey) {
  return [
    sessionKey.platform,
    sessionKey.encryptCurrentUserId,
    sessionKey.encryptBossId,
    sessionKey.encryptJobId
  ].join(':')
}

function getOpenClawConfig() {
  const autoReminderConfig = readConfigFile('boss.json')?.autoReminder ?? {}
  const openclawConfig = autoReminderConfig?.openclaw ?? {}
  return {
    enabled: openclawConfig?.enabled ?? false,
    launcherAgentId: openclawConfig?.launcherAgentId ?? 'qq-boss-orchestrator',
    conversationAgentId:
      openclawConfig?.conversationAgentId ?? openclawConfig?.agentId ?? 'boss-chat-agent',
    channelName: openclawConfig?.channelName ?? 'boss',
    lowConfidenceThreshold: Number(openclawConfig?.lowConfidenceThreshold ?? 0.65),
    timeoutSeconds: Number(openclawConfig?.timeoutSeconds ?? 120),
    transport: openclawConfig?.transport ?? 'gateway',
    cliBin: process.env.GGR_OPENCLAW_CLI_BIN || 'openclaw',
    enableAutoWake: openclawConfig?.autoWake !== false
  }
}

function normalizeAction(action: unknown): OpenClawAction {
  if (action === 'reply' || action === 'wait' || action === 'ignore' || action === 'handoff') {
    return action
  }
  return 'wait'
}

function clampConfidence(value: unknown) {
  const numeric = Number(value)
  if (Number.isNaN(numeric)) {
    return undefined
  }
  if (numeric < 0) {
    return 0
  }
  if (numeric > 1) {
    return 1
  }
  return numeric
}

function buildOpenClawPrompt(payload: OpenClawTurnPayload) {
  const config = getOpenClawConfig()
  return JSON.stringify(
    {
      task: 'Decide how the candidate should respond to the recruiter in this BOSS conversation.',
      channel: {
        name: config.channelName,
        peerModel: 'boss-to-openclaw-main-session'
      },
      contract: {
        output: {
          action: 'reply | wait | ignore | handoff',
          reply: 'required when action=reply',
          reason: 'short explanation',
          confidence: '0-1'
        },
        rules: [
          'Reply as the candidate, not as an assistant.',
          'Do not fabricate resume or job facts.',
          'Be concise and professional.',
          'If the topic is salary, availability, interview scheduling, privacy, or contract terms and confidence is low, return handoff.',
          'Return JSON only.'
        ]
      },
      session: payload.sessionKey,
      candidateProfile: payload.candidateProfile,
      jobContext: payload.jobContext,
      inboundMessages: payload.inboundMessages
    },
    null,
    2
  )
}

async function ensureGatewayReadyIfNeeded() {
  const { transport, enableAutoWake } = getOpenClawConfig()
  if (transport === 'local' || !enableAutoWake) {
    return
  }
  const wakeScript = 'ops\\openclaw-wake.ps1'
  await execFileAsync(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', wakeScript],
    {
      cwd: process.cwd(),
      timeout: 180 * 1000,
      windowsHide: true
    }
  )
}

export async function runOpenClawTurn(
  payload: OpenClawTurnPayload,
  {
    runner = execFileAsync
  }: {
    runner?: typeof execFileAsync
  } = {}
): Promise<OpenClawTurnResult> {
  const config = getOpenClawConfig()
  if (!config.enabled) {
    return {
      action: 'wait',
      reason: 'openclaw disabled'
    }
  }

  await ensureGatewayReadyIfNeeded()

  const args = ['agent', '--session-id', payload.threadId, '--message', buildOpenClawPrompt(payload), '--json']
  if (config.conversationAgentId?.trim()) {
    args.push('--agent', config.conversationAgentId.trim())
  }
  if (config.transport === 'local') {
    args.push('--local')
  }
  if (Number.isFinite(config.timeoutSeconds) && config.timeoutSeconds > 0) {
    args.push('--timeout', String(config.timeoutSeconds))
  }

  const { stdout } = await runner(config.cliBin, args, {
    cwd: process.cwd(),
    timeout: Math.max(config.timeoutSeconds * 1000, 10 * 1000),
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024
  })

  let rawResult: any = null
  try {
    rawResult = JSON.parse(stdout)
  } catch (error) {
    throw new Error(`OPENCLAW_INVALID_JSON: ${error instanceof Error ? error.message : String(error)}`)
  }

  const messageText =
    rawResult?.response?.message ??
    rawResult?.message ??
    rawResult?.content ??
    rawResult?.reply ??
    ''

  let parsedContent: any = rawResult
  if (typeof messageText === 'string' && messageText.trim()) {
    try {
      parsedContent = JSON.parse(messageText)
    } catch {
      parsedContent = rawResult
    }
  }

  const result: OpenClawTurnResult = {
    action: normalizeAction(parsedContent?.action),
    reply: typeof parsedContent?.reply === 'string' ? parsedContent.reply.trim() : undefined,
    reason: typeof parsedContent?.reason === 'string' ? parsedContent.reason.trim() : undefined,
    confidence: clampConfidence(parsedContent?.confidence),
    openclawRunId:
      rawResult?.runId ??
      rawResult?.id ??
      parsedContent?.openclawRunId ??
      parsedContent?.runId,
    rawText: typeof messageText === 'string' ? messageText : undefined
  }

  if (result.action === 'reply' && !result.reply) {
    return {
      action: 'handoff',
      reason: 'reply action without reply text',
      confidence: result.confidence,
      openclawRunId: result.openclawRunId,
      rawText: result.rawText
    }
  }

  if (
    result.action === 'reply' &&
    typeof result.confidence === 'number' &&
    result.confidence < config.lowConfidenceThreshold
  ) {
    return {
      action: 'handoff',
      reason: result.reason || 'low confidence',
      confidence: result.confidence,
      openclawRunId: result.openclawRunId,
      rawText: result.rawText
    }
  }

  return result
}
