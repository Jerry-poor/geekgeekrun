# OpenClaw 接管 BOSS 全量会话详细 PRD

## 1. 背景

当前仓库中，BOSS 对话相关能力主要分成两类：

1. 新开聊
   - 自动找职位
   - 点击 `立即沟通`
   - 发送开场白

2. 已读未回提醒
   - 扫描聊天列表
   - 判断是否达到提醒条件
   - 生成一条提醒内容或发送表情

现状的核心问题不是“不能自动回复”，而是“没有真正的会话层”：

- 每次回复更像一次性的 prompt 调用
- 对话上下文没有被持续维护
- 不同岗位/不同 Boss 的上下文边界不够清晰
- 不能把 OpenClaw 的内部 thread 能力用起来
- 缺少面向全量会话的幂等、恢复、转人工、风控降级机制

本 PRD 的目标，是把 BOSS 作为一个外部消息通道接入 OpenClaw，使 OpenClaw 成为真正的会话决策核心，而 GeekGeekRun 仍负责浏览器、页面、登录态、消息收发和落库。

## 2. 目标

### 2.1 总目标

让 OpenClaw 接管与 BOSS 的完整会话决策链路：

1. BOSS 新消息进入系统后，自动映射到对应 OpenClaw thread
2. OpenClaw 基于同一 thread 维护长期会话记忆
3. OpenClaw 返回结构化动作而不是纯文本
4. GeekGeekRun 根据动作决定自动回复、等待、忽略或转人工
5. 整个链路可恢复、可观察、可灰度上线

### 2.2 子目标

- 同一个 Boss 同一个 Job 的对话上下文不串线
- 同一条消息不会被重复处理
- 自动回复前具备二次确认
- 命中风控或低置信度场景时可自动降级
- 保留和现有 worker / daemon 架构兼容
- QQ bot 只负责唤起启动型 agent，不承载后续 Boss 会话收发

## 2.3 双 Agent 模型

本方案采用两个不同职责的 OpenClaw agent：

1. `launcherAgent`
   - 由 QQ bot 唤起
   - 负责读取用户输入的筛选条件
   - 负责启动主进程或打招呼流程
   - 可以调用打招呼、简历同步、配置修改等 skill
2. `conversationAgent`
   - 不走 QQ channel
   - 只绑定 Boss 自定义 channel
   - 只负责 Boss 会话收发与回复决策
   - 不具备打招呼、改简历、改配置等能力

两者之间的关系是：

- `launcherAgent` 启动主进程
- 主进程打开 Boss channel bridge API
- 后续 Boss 聊天由 `conversationAgent` 通过 Boss channel bridge 进入 OpenClaw 主会话桶
- QQ bot 不再承接这些 Boss 对话 turn

## 3. 非目标

以下内容不在本期范围：

- OpenClaw 直接操控 Puppeteer 页面
- 自动绕过 BOSS 安全页
- 重新设计整个 GeekGeekRun UI
- 把“附件简历同步”与会话代理合并成一个 worker
- 一次性替换所有旧逻辑而不做灰度

## 4. 当前代码基线

当前仓库中可复用的关键能力如下。

### 4.1 页面采集与发送能力

- [index.ts](/f:/Git/geekgeekrun/packages/ui/src/main/flow/READ_NO_REPLY_AUTO_REMINDER_MAIN/index.ts)
- [boss-operation.ts](/f:/Git/geekgeekrun/packages/ui/src/main/flow/READ_NO_REPLY_AUTO_REMINDER_MAIN/boss-operation.ts)

现有能力包括：

- 扫描会话列表
- 获取当前会话的历史消息
- 判断职位是否关闭
- 在输入框中发消息
- 写入聊天消息记录

### 4.2 worker 与 daemon 调度能力

- [index.ts](/f:/Git/geekgeekrun/packages/ui/src/main/flow/OPEN_SETTING_WINDOW/ipc/index.ts)

现有能力包括：

- 启动 worker
- 停止 worker
- 获取 worker 状态

### 4.3 OpenClaw 环境管理能力

- [openclaw-wake.ps1](/f:/Git/geekgeekrun/ops/openclaw-wake.ps1)
- [openclaw-sleep.ps1](/f:/Git/geekgeekrun/ops/openclaw-sleep.ps1)

现有能力包括：

- 唤醒 OpenClaw gateway
- 启动 OpenClaw node
- 检查节点与 gateway 状态

### 4.4 当前缺失能力

当前没有以下能力：

- BOSS 会话到 OpenClaw thread 的稳定映射
- thread 级会话记忆
- 面向会话的结构化动作协议
- 面向会话的状态表与 turn log
- 全链路幂等控制

## 5. 核心设计原则

### 5.1 明确职责边界

GeekGeekRun 负责：

- 页面自动化
- 会话列表扫描
- 消息采集
- 消息发送
- 登录态恢复
- 风控页阻断
- 本地落库

OpenClaw 负责：

- 维护 thread
- 整理上下文
- 调用内部工具
- 生成动作决策

### 5.2 不让 OpenClaw 直接碰页面

如果 OpenClaw 同时负责 reasoning 和页面执行，会带来：

- 重试边界不清晰
- 幂等难做
- 风控恢复链路混乱
- 排查困难

因此本设计要求：

- OpenClaw 只输出动作
- 页面执行只由 GeekGeekRun worker 完成

### 5.3 会话必须按岗位隔离

同一个 Boss 的多个职位必须拆成不同 thread，否则：

- JD 会串
- 对话记忆会污染
- 面试安排和薪资讨论会混淆

## 6. 用户故事

### 6.1 普通自动回复

作为候选人，当 Boss 发来新的问题时，系统应自动将该消息送入 OpenClaw thread，OpenClaw 基于过往上下文给出回复建议，系统在满足自动回复条件时将其发回。

### 6.2 连续会话

作为候选人，我希望同一个 Boss 同一个岗位的连续对话使用同一条 OpenClaw thread，而不是每次从零开始。

### 6.3 人工接管

作为候选人，当问题涉及薪资、入职时间、面试安排、隐私信息、合同等敏感话题时，系统应自动转人工而不是盲发。

### 6.4 风控恢复

作为系统维护者，当页面进入安全页、登录失效页或不可恢复状态时，系统应停止自动发消息并等待人工恢复。

## 7. 目标架构

```text
QQ Bot
  -> launcherAgent
  -> 主进程 / 启动脚本
  -> Boss Channel Bridge API
  -> BOSS Conversation Agent Worker
  -> Boss 自定义 Channel
  -> conversationAgent
  -> OpenClaw Main Session Bucket
  -> Action Result
  -> Reply Executor
  -> DB / Logs / Metrics
```

建议新增如下模块：

- `packages/ui/src/main/flow/BOSS_CONVERSATION_AGENT_MAIN/index.ts`
- `packages/ui/src/main/features/boss-conversation-router/`
- `packages/ui/src/main/features/openclaw-bridge/`
- `packages/ui/src/main/features/conversation-session-store/`

## 8. 会话模型

### 8.1 会话唯一键

每个 OpenClaw thread 必须绑定到以下唯一键：

```ts
type BossConversationSessionKey = {
  platform: 'boss'
  encryptBossId: string
  encryptJobId: string
  encryptCurrentUserId: string
}
```

### 8.2 选择该键的原因

必须同时包含：

- `encryptBossId`
  - 区分不同招聘者
- `encryptJobId`
  - 区分同一 Boss 的不同职位
- `encryptCurrentUserId`
  - 区分当前用户账号

### 8.3 会话状态

推荐状态枚举：

- `active`
- `processing`
- `blocked`
- `handoff`
- `closed`

## 9. OpenClaw 动作协议

OpenClaw 每次 turn 必须返回结构化动作。

### 9.1 响应格式

```json
{
  "action": "reply",
  "reply": "您好，我这边主要做 Python 后端和 AI Agent 方向，方便了解下岗位当前最看重的项目经验吗？",
  "reason": "对方询问技术匹配度，适合简洁回复",
  "confidence": 0.84,
  "meta": {
    "topic": "tech-fit",
    "needsHumanReview": false
  }
}
```

### 9.2 支持的动作

- `reply`
  - 自动发回 BOSS
- `wait`
  - 暂不回复，等待更多上下文
- `ignore`
  - 明确忽略本次触发
- `handoff`
  - 转人工

### 9.3 协议约束

- `reply` 时必须包含 `reply`
- `handoff` 时必须给出 `reason`
- `confidence` 必须在 `0-1` 之间
- `reply` 文本不能为空

## 10. 上下文构造规则

OpenClaw 的上下文必须分层输入，而不是每轮重新拼一长串自由文本。

### 10.1 固定系统层

内容包括：

- 代表候选人本人说话
- 不编造成就、经历、薪资、在职状态
- 不承诺 offer、面试时间、入职时间
- 语气职业、简洁、自然

### 10.2 候选人资料层

来源：

- `resumes.json`
- 未来可加用户档案表

建议摘要字段：

- 技术栈
- 近几年经历
- 项目成果
- 求职意向
- 不可回答的话题

### 10.3 岗位上下文层

来源：

- `job_info`
- `company_info`
- 开聊记录

建议字段：

- `encryptJobId`
- 岗位名
- 公司名
- 岗位描述摘要
- 开场白来源
- 当前岗位状态

### 10.4 会话增量层

原则：

- 每轮只投递新增消息
- thread 自己维持长期记忆
- 不在每轮都重传完整历史

## 11. 新增数据库设计

## 11.1 `conversation_session`

建议字段：

- `id`
- `platform`
- `encryptBossId`
- `encryptJobId`
- `encryptCurrentUserId`
- `openclawThreadId`
- `status`
- `lastSyncedMid`
- `lastInboundAt`
- `lastOutboundAt`
- `createdAt`
- `updatedAt`

建议唯一约束：

- `(platform, encryptBossId, encryptJobId, encryptCurrentUserId)`

## 11.2 `conversation_turn_log`

建议字段：

- `id`
- `sessionId`
- `triggerMessageMid`
- `openclawRunId`
- `decisionAction`
- `replyText`
- `confidence`
- `status`
- `errorMessage`
- `createdAt`

建议状态：

- `queued`
- `processing`
- `sent`
- `skipped`
- `handoff`
- `error`

## 11.3 `conversation_message_checkpoint`

建议字段：

- `id`
- `sessionId`
- `mid`
- `direction`
- `messageTime`
- `syncedAt`

建议唯一约束：

- `(sessionId, mid)`

## 12. 主流程设计

### 12.1 新增 worker

新增 worker：

- `BOSS_CONVERSATION_AGENT_MAIN`

建议入口文件：

- [index.ts](/f:/Git/geekgeekrun/packages/ui/src/main/flow/READ_NO_REPLY_AUTO_REMINDER_MAIN/index.ts) 可复用其中的聊天采集和发送逻辑
- 新入口建议为：
  - `packages/ui/src/main/flow/BOSS_CONVERSATION_AGENT_MAIN/index.ts`

### 12.2 主循环状态机

主循环建议如下：

1. 启动浏览器
2. 校验登录状态
3. 扫描聊天列表
4. 识别需要处理的会话
5. 打开目标会话
6. 拉取当前会话消息
7. 提取尚未同步的新入站消息
8. 生成或获取 `conversation_session`
9. 投递消息到 OpenClaw bridge
10. 获取动作结果
11. 若 `reply`，执行发信前检查
12. 发送消息
13. 写入 turn log / checkpoint
14. 继续下一个会话

### 12.3 会话扫描原则

会话扫描顺序建议：

1. 未读消息优先
2. 最近入站消息优先
3. 被标记为 `handoff` 的会话不再自动处理
4. `blocked` 会话仅做状态展示，不自动发信

## 13. OpenClaw Bridge 设计

### 13.1 责任

`openclaw-bridge` 负责：

- 确认 gateway 可用
- 获取或创建 thread
- 追加消息
- 发起 turn
- 解析结构化动作

### 13.2 推荐接口

```ts
type EnsureOpenClawReady = () => Promise<void>

type GetOrCreateThread = (
  sessionKey: BossConversationSessionKey
) => Promise<{ threadId: string }>

type RunConversationTurn = (input: {
  sessionKey: BossConversationSessionKey
  threadId: string
  inboundMessages: Array<{
    mid: string
    text: string
    time: number
    sender: 'boss' | 'self'
  }>
  candidateProfile: object
  jobContext: object
}) => Promise<{
  action: 'reply' | 'wait' | 'ignore' | 'handoff'
  reply?: string
  reason?: string
  confidence?: number
  openclawRunId?: string
}>
```

### 13.3 `conversationAgent` 约束

Boss channel 对应的 `conversationAgent` 必须遵守：

- 不虚构简历内容
- 不输出多轮方案，只输出当前动作
- 输出严格 JSON
- 不尝试操作页面
- 不调用打招呼、改简历、改筛选条件等 launcher 专属能力

## 14. 自动回复执行规则

即使 OpenClaw 返回 `reply`，真正发送前也必须经过二次确认。

### 14.1 二次确认条件

发送前必须同时满足：

1. 当前最后一条消息仍来自 Boss
2. 人工没有插入新消息
3. 当前对话未被标记 `handoff`
4. 当前岗位未关闭
5. 当前页面不在安全页
6. 当前登录态仍然有效
7. 没超过节流阈值

### 14.2 任一失败时的处理

- 不发送
- 当前 turn 记录为 `skipped`
- 动作降级为 `wait`

## 15. 幂等与并发设计

### 15.1 幂等

同一条 BOSS 消息只能触发一次 OpenClaw turn。

判断依据：

- `sessionId`
- `mid`
- `conversation_message_checkpoint`

### 15.2 并发锁

同一个 `sessionId` 在任意时间只允许一个执行流程。

建议：

- 进程内 `Map<sessionId, Promise>`
- 数据库 `status=processing`

### 15.3 重启恢复

重启后恢复依赖：

- `conversation_session.lastSyncedMid`
- `conversation_message_checkpoint`
- `conversation_turn_log`

## 16. 风控与异常处理

### 16.1 安全页

若进入安全页：

- 停止自动发消息
- 标记当前 worker 为 `blocked`
- 不再继续推进会话
- 由人工恢复后重启

### 16.2 不可恢复安全页

对于不可恢复安全页：

- 不等待验证码
- 直接要求人工在同一 `userDataDir` 中重新登录
- 恢复后从 checkpoint 继续

### 16.3 登录失效

登录失效时：

- 停止 worker
- 上报 `LOGIN_STATUS_INVALID`
- 不允许继续自动回复

### 16.4 OpenClaw 不可用

若 OpenClaw gateway 或 node 不可用：

- 本轮标记为 `error`
- 不降级为旧 LLM one-shot
- 保持会话待处理状态，等待下一轮重试

## 17. 配置扩展

建议在 [boss.json](/f:/Git/geekgeekrun/packages/geek-auto-start-chat-with-boss/default-config-file/boss.json) 的 `autoReminder` 下新增：

```json
{
  "autoReminder": {
    "mode": "openclaw-thread",
    "throttleIntervalMinutes": 10,
    "recentMessageQuantityForLlm": 8,
    "openclaw": {
      "enabled": true,
      "gatewayUrl": "http://127.0.0.1:18789",
      "launcherAgentId": "qq-boss-orchestrator",
      "conversationAgentId": "boss-chat-agent",
      "channelName": "boss",
      "autoReply": true,
      "lowConfidenceThreshold": 0.65,
      "requireHumanReviewForLowConfidence": true,
      "fallbackAction": "wait",
      "maxAutoReplyPerSessionPerDay": 10
    }
  }
}
```

## 18. UI 与 IPC 变更

建议在设置页增加：

- OpenClaw 接管开关
- OpenClaw gateway 地址
- 低置信度阈值
- 是否自动回复
- 是否开启敏感话题强制转人工

可扩展 IPC：

- `run-boss-conversation-agent`
- `stop-boss-conversation-agent`
- `get-boss-conversation-session-list`
- `mark-session-handoff`
- `resume-session-auto-reply`

现有 IPC 入口参考：

- [index.ts](/f:/Git/geekgeekrun/packages/ui/src/main/flow/OPEN_SETTING_WINDOW/ipc/index.ts)

## 19. 埋点与观测

建议新增指标：

- 本日接收会话数
- 本日自动回复次数
- `reply / wait / ignore / handoff` 分布
- OpenClaw 请求耗时
- 低置信度转人工次数
- 安全页阻断次数
- 登录失效次数

建议日志字段：

- `sessionId`
- `encryptBossId`
- `encryptJobId`
- `mid`
- `action`
- `confidence`
- `threadId`
- `openclawRunId`

## 20. 验收标准

### 20.1 Phase 1

目标：

- 完成 session 映射和 thread 创建
- 不自动发消息

验收：

- 新消息能稳定映射到同一 thread
- 不同岗位不会串 thread
- 同一条消息不会重复进入 OpenClaw

### 20.2 Phase 2

目标：

- 支持 `reply` 自动发送

验收：

- 发送前能执行二次确认
- 回复发送后能落库
- 同一条消息不会重复回复

### 20.3 Phase 3

目标：

- 开场白、追聊、问答统一走 OpenClaw

验收：

- 新开聊和老会话均可进入统一 thread
- 不再依赖旧的 one-shot prompt 生成路径

### 20.4 Phase 4

目标：

- 完成人工接管、低置信度转人工、风控阻断

验收：

- 敏感问题不会自动误发
- 安全页或登录失效时系统停止自动发信

## 21. 实施阶段建议

### Phase 1

先做基础设施：

1. 新增数据表
2. 新增 `conversation-session-store`
3. 新增 `openclaw-bridge`
4. 新增 `BOSS_CONVERSATION_AGENT_MAIN`

### Phase 2

完成自动回复闭环：

1. 新增动作协议校验
2. 新增二次确认逻辑
3. 新增 turn log

### Phase 3

替换旧会话生成方式：

1. 把追聊逻辑切到 OpenClaw
2. 把开场白逻辑切到 OpenClaw
3. 保留旧实现作为灰度回退路径

### Phase 4

增加恢复和运营能力：

1. 人工接管
2. 安全页阻断
3. 低置信度策略
4. 控制台与会话观察面板

## 22. 主要风险

### 22.1 会话串线

风险：

- sessionKey 设计不完整导致不同岗位串话

措施：

- 必须包含 `encryptJobId`
- 增加唯一索引和回归用例

### 22.2 重复回复

风险：

- 页面刷新、worker 重启或网络波动导致重复发送

措施：

- checkpoint 去重
- 发送前二次确认
- turn log 幂等检查

### 22.3 OpenClaw 输出不稳定

风险：

- JSON 不合法
- 动作不符合协议

措施：

- 加协议校验器
- 不合法结果直接转 `wait` 或 `handoff`

### 22.4 风控打断

风险：

- 页面切到安全页但系统仍试图继续发消息

措施：

- 发送前统一校验页面状态
- 命中安全页直接阻断 worker

## 23. 开放问题

以下问题在实施前需要最终确认：

1. OpenClaw thread 与 agent 的具体 API 形式是否固定
2. 是否允许同一个会话在低置信度时生成“建议回复”给人工确认
3. 是否需要按公司或岗位配置不同的 agent 策略
4. 是否需要把图片、附件、链接消息也纳入 thread 输入
5. 是否需要在 UI 中提供会话级开关和接管状态页

## 24. 结论

本 PRD 的核心不是再做一个“更聪明的自动回复器”，而是建立一个稳定的会话桥接架构：

- BOSS 是消息通道
- GeekGeekRun 是浏览器与执行层
- OpenClaw 是 thread 与决策层

只有按这个边界设计，后续才有可能稳定支持：

- 长期会话记忆
- 多岗位并行
- 自动回复与人工接管共存
- 风控后的可恢复运行
