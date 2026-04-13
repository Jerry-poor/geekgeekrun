# OpenClaw 接管 BOSS 会话

## 1. 文档目的

这份文档描述当前仓库中 OpenClaw 接管 BOSS 会话的真实实现状态，重点说明：

- 已经落地的架构
- 当前 worker、bridge、数据库与 UI 的对应关系
- 自动回复链路中的实际行为
- 仍未实现或仍需谨慎使用的部分

它不是一份纯规划 PRD，而是面向当前代码的实现对齐文档。

## 2. 当前实现概览

当前仓库已经落地了一套可运行的 OpenClaw 会话接管链路：

1. BOSS 会话由 `bossConversationAgentMain` worker 扫描
2. 同一 `Boss + Job + CurrentUser` 被映射到固定 session key
3. 同一 session key 被映射到固定 OpenClaw thread id
4. OpenClaw 返回结构化动作：`reply / wait / ignore / handoff`
5. GeekGeekRun 根据动作决定是否自动发送回复
6. 会话 session、turn log、checkpoint 会落库到 SQLite
7. UI 页面可以配置接管参数并查看 session / turn log
8. `boss-channel-bridge` 脚本可供 OpenClaw 在会话级执行查找、拉取、发送

对应实现入口：

- 主 worker：`packages/ui/src/main/flow/BOSS_CONVERSATION_AGENT_MAIN/index.ts`
- 路由层：`packages/ui/src/main/features/boss-conversation-router/index.ts`
- OpenClaw bridge：`packages/ui/src/main/features/openclaw-bridge/index.ts`
- 会话存储：`packages/ui/src/main/features/conversation-session-store/index.ts`
- 默认配置：`packages/geek-auto-start-chat-with-boss/default-config-file/boss.json`
- UI 页面：`packages/ui/src/renderer/src/page/MainLayout/BossConversationAgent.vue`
- Boss channel bridge 文档：`openclaw_api/boss-channel-bridge/README.md`

## 3. 当前职责边界

当前代码中的职责边界如下。

### 3.1 GeekGeekRun 负责

- 启动并维持浏览器与登录态
- 扫描 BOSS 聊天列表
- 打开目标会话
- 采集页面中的聊天消息
- 将消息写入本地数据库
- 组装 OpenClaw 输入
- 把 OpenClaw 的最终 `reply` 发回到 BOSS 输入框
- 维护 session、checkpoint、turn log

### 3.2 OpenClaw 负责

- 基于固定 thread 维护会话上下文
- 根据输入做当前轮动作决策
- 返回结构化结果而不是自由文本

### 3.3 推荐角色拆分

仓库中的文档与默认配置仍采用双 Agent 语义：

- `launcherAgent`
  - 用于 QQ bot 或启动型入口
  - 负责启动流程、套用筛选条件等任务型动作
  - 必须通过 `openclaw_api/geekgeekrun-flow-runner` 调用 `status/start/stop`，不能自己点击 UI
  - 在执行 `stop-flow.ps1` / `stop-all.ps1` 后，需要读取返回的 `runSummary` / `runSummaries`
  - 当 stop summary 存在时，需要向 QQ 侧返回本轮：
    - 已查看岗位数
    - 已打招呼岗位数
    - 必要时附带最近若干条岗位摘要
  - 对 `auto-chat` 启动成功的判断，不应只看 worker 存活；应至少等到 worker 上报 `recommend-page-ready = fulfilled`
- `conversationAgent`
  - 用于 BOSS recruiter 会话
  - 只负责 BOSS 对话决策

### 3.4 Skill 镜像维护

默认情况下，`skill/geekgeekrun-flow-runner` 仍应视为本仓库内的主维护副本。  
`openclaw_api/geekgeekrun-flow-runner` 是供 OpenClaw 侧消费的镜像副本。

但如果 OpenClaw 侧已经先发生了必要修改，可以先从 `openclaw_api` 反向拉回 `skill`，再继续以 `skill` 为主维护。

同步脚本：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "F:\Git\geekgeekrun\ops\sync-openclaw-skill.ps1"
```

持续监听本地 skill 改动并同步到 OpenClaw 镜像：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "F:\Git\geekgeekrun\ops\sync-openclaw-skill.ps1" -Watch
```

同步规则：

- 默认方向是从 `skill/<name>` 覆盖到 `openclaw_api/<name>`
- 若需要把 OpenClaw 侧改动回拉到主 skill，可执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "F:\Git\geekgeekrun\ops\sync-openclaw-skill.ps1" -Direction pull
```

- 默认会删除镜像侧多余文件
- 会忽略 `__pycache__` 与 `.pyc`
- 正常情况下应只修改主副本，再执行同步脚本
- 如果先改了 OpenClaw 镜像，应先执行一次 `-Direction pull`，避免后续 `push` 把变更覆盖掉

但需要注意：当前主代码真正直接调用的是 `conversationAgentId / agentId`。  
`launcherAgentId` 主要体现在配置和外围文档约定中，而不是当前会话 worker 的核心执行路径。

## 4. 当前会话模型

### 4.1 Session Key

当前已经落地的唯一键为：

```ts
type BossConversationSessionKey = {
  platform: 'boss'
  encryptBossId: string
  encryptJobId: string
  encryptCurrentUserId: string
}
```

来源实现：

- `buildBossConversationSessionKey()`
- `buildOpenClawThreadId()`

### 4.2 Thread ID

当前 thread id 直接按以下格式拼接：

```text
boss:<encryptCurrentUserId>:<encryptBossId>:<encryptJobId>
```

这意味着：

- 同一个 Boss 的不同岗位不会串线
- 同一个账号下不同会话可稳定复用 thread

### 4.3 Session 状态

当前代码与数据库中已经使用的状态包括：

- `active`
- `processing`
- `blocked`
- `handoff`
- `closed`

其中：

- 收到新消息并准备处理时，会先标记为 `processing`
- 正常完成后回到 `active`
- OpenClaw 返回转人工时会标记为 `handoff`
- 运行异常时会标记为 `blocked`

## 5. 当前数据库落地情况

当前迁移 `1769000000000-AddConversationAgentTables.ts` 已经创建了三张表。

### 5.1 `conversation_session`

字段包括：

- `platform`
- `encryptBossId`
- `encryptJobId`
- `encryptCurrentUserId`
- `openclawThreadId`
- `status`
- `lastSyncedMid`
- `lastInboundAt`
- `lastOutboundAt`
- `lastErrorMessage`
- `createdAt`
- `updatedAt`

唯一索引：

- `(platform, encryptBossId, encryptJobId, encryptCurrentUserId)`

### 5.2 `conversation_turn_log`

字段包括：

- `sessionId`
- `triggerMessageMid`
- `openclawRunId`
- `decisionAction`
- `replyText`
- `confidence`
- `status`
- `errorMessage`
- `createdAt`

### 5.3 `conversation_message_checkpoint`

字段包括：

- `sessionId`
- `mid`
- `direction`
- `messageTime`
- `syncedAt`

唯一索引：

- `(sessionId, mid)`

这说明早期文档中“建议新增数据表”的部分已经不再是计划，而是现状。

## 6. 当前 OpenClaw 输入与动作协议

### 6.1 输入构造

当前传给 OpenClaw 的 payload 包含：

- `session`
- `candidateProfile`
- `jobContext`
- `inboundMessages`

其中 `candidateProfile` 当前来自：

- `resumes.json` 的第一个简历对象
- 经 `formatResumeJsonToMarkdown()` 转为 Markdown

### 6.2 Prompt 契约

当前 `openclaw-bridge` 会强制向 OpenClaw 说明：

- 以候选人身份回复
- 不要虚构简历或岗位事实
- 保持专业简洁
- 低置信度且涉及敏感话题时返回 `handoff`
- 只返回 JSON

### 6.3 支持动作

当前已实际支持的动作为：

- `reply`
- `wait`
- `ignore`
- `handoff`

### 6.4 动作校验与降级

当前 bridge 已实现两类保护：

1. 如果返回 `reply` 但没有 `reply` 文本，则强制降级为 `handoff`
2. 如果返回 `reply` 且 `confidence < lowConfidenceThreshold`，则强制降级为 `handoff`

这部分已经是代码行为，不再只是设计建议。

## 7. 当前主流程

### 7.1 Worker 主循环

`BOSS_CONVERSATION_AGENT_MAIN` 的当前主循环为：

1. 恢复登录态
2. 启动浏览器并打开 BOSS 聊天页
3. 扫描聊天列表
4. 识别值得检查的会话
5. 打开目标会话
6. 拉取消息历史
7. 保存当前聊天记录到数据库
8. 判断最新消息是否来自 Boss
9. 判断职位是否关闭
10. 生成 OpenClaw 输入并处理 turn
11. 如满足条件则发送回复
12. 写入 checkpoint 与 turn log

### 7.2 去重逻辑

当前并不是简单按“最后一条消息”直接调用 OpenClaw，而是会先检查：

- `conversation_message_checkpoint`

如果某条 `mid` 已存在 checkpoint，则不再重复进入 OpenClaw。

因此，“同一条消息不会被重复处理”已经有实际实现。

### 7.3 自动发送前校验

当前自动发送前，已明确做了以下校验：

1. 最新消息仍然来自 Boss
2. 回复文本非空

此外在主循环里还会提前阻断：

- 职位已关闭
- 页面进入安全页 / 拒绝访问页
- 登录状态失效

需要注意的是，早期 PRD 中更完整的“发送前七项检查”并没有全部以独立函数形式落地；当前落地的是核心必需项，而不是原文中的全部清单。

## 8. 当前配置项

默认配置位于 `packages/geek-auto-start-chat-with-boss/default-config-file/boss.json`。

当前 `autoReminder.openclaw` 已包含：

```json
{
  "enabled": false,
  "launcherAgentId": "qq-boss-orchestrator",
  "conversationAgentId": "boss-chat-agent",
  "agentId": "boss-chat-agent",
  "channelName": "boss",
  "transport": "gateway",
  "autoWake": true,
  "autoReply": true,
  "lowConfidenceThreshold": 0.65,
  "timeoutSeconds": 120
}
```

文档需要注意两个现实点：

1. 当前默认是 `enabled: false`
2. UI 页面主要编辑的是 `agentId`，而 bridge 运行时会优先读取 `conversationAgentId`，其次回退到 `agentId`

因此配置上存在轻微“双字段兼容”状态，文档应写清楚，而不是假设只有单一字段。

## 9. 当前 UI 能力

`BossConversationAgent.vue` 已经提供以下能力：

- 启用 / 禁用 OpenClaw 接管
- 配置 `agentId`
- 配置传输方式 `gateway / local`
- 配置超时秒数
- 配置低置信度阈值
- 配置是否自动发送 `reply`
- 配置是否自动唤醒 OpenClaw gateway
- 启动会话接管 worker
- 停止会话接管 worker
- 查看 session 列表
- 查看 turn log 列表

也就是说，早期文档里“建议在设置页增加开关和日志观察面板”的部分已经落地了主体能力。

## 10. 当前 Boss Channel Bridge

`openclaw_api/boss-channel-bridge` 已经提供三类脚本调用能力：

- `boss.channel.findConversation`
- `boss.channel.pullConversation`
- `boss.channel.sendMessage`

实际语义如下：

- `findConversation`
  - 在当前 BOSS 会话列表里定位会话
- `pullConversation`
  - 打开并抓取会话，同时返回结构化 `openclawInput`
- `sendMessage`
  - 向当前 live chat 输入并发送文本

当前限制：

- 这些脚本不负责启动 worker
- 需要 `bossConversationAgentMain` 已经运行并连接 daemon

## 11. 当前异常与阻断机制

### 11.1 登录失效

登录失效时，worker 会退出并返回：

- `LOGIN_STATUS_INVALID`

### 11.2 安全页 / 拒绝访问

命中以下 URL 会直接阻断：

- `403.html`
- `error.html`
- `verify-slider`
- `security_check=1`

此时 worker 会退出：

- `ACCESS_IS_DENIED`

### 11.3 OpenClaw 不可用

如果 OpenClaw 返回非法 JSON、调用超时或执行失败：

- 当前 turn 会写成 `error`
- session 会标记为 `blocked`
- 不会降级回旧的一次性 LLM 路径

这一点与旧 PRD 预期是一致的，而且已经实现。

## 12. 已实现与未完全实现的边界

### 12.1 已实现

- 固定 session key 与固定 thread id
- OpenClaw 结构化动作协议
- 低置信度转 `handoff`
- SQLite session / turn / checkpoint 落库
- BOSS conversation worker
- Boss channel bridge
- 基础 UI 配置与日志查看

### 12.2 未完全实现或尚未统一

- 文档里提到的 `launcherAgent` 主链路仍主要是外围约定，不是当前会话 worker 的核心执行路径
- 发送前的全部“二次确认清单”没有完整封装成单一校验模块
- UI 目前没有会话级 `mark handoff / resume auto reply` 操作按钮
- 文档中曾提到的更细粒度运营面板、敏感话题策略开关、会话级人工接管入口，目前尚未完整落地
- 配置层同时保留 `conversationAgentId` 和 `agentId` 兼容字段，后续可以统一

## 13. 结论

当前仓库已经不是“准备接入 OpenClaw”，而是已经具备可运行的会话接管基础设施：

- BOSS 页面负责消息通道与页面执行
- GeekGeekRun 负责路由、落库、幂等和发送
- OpenClaw 负责 thread 内的动作决策

因此后续文档更新应遵循一个原则：

- 已落地的能力按“当前实现”描述
- 尚未完成的能力单独标成“当前限制”或“后续演进”

不要再把已存在的 worker、bridge、数据表和 UI 写成“建议新增”。
