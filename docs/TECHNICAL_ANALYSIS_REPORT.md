# 技术分析整合报告

## 1. 文档目的

这份文档用于整合仓库中分散的过滤、安全页、反爬影响和技术深度报告，作为当前应持续维护的正式分析稿。

本整合稿吸收了以下历史材料中的核心结论：

- `ANALYSIS_FILTER_AND_SECURITY.md`
- `ANTI_CRAWLER_IMPACT_ASSESSMENT.md`
- `ANTI_CRAWLER_MODIFICATION_IMPACT.md`
- `TECHNICAL_DEEP_DIVE_IMPLEMENTATION.md`
- `MERGED_TECHNICAL_REPORT.md`
- `QUICK_REFERENCE_FILTER_SECURITY.md`

整合原则：

1. 以当前仓库代码结构为准
2. 相互冲突时，以“修正后结论”和“更接近当前实现的描述”为准
3. 保留技术结论，去掉过程性、状态性和一次性沟通内容

## 2. 总体结论

当前仓库在过滤、页面安全检测、运行时保护和分析报告方面，可以归纳为以下结论：

1. 过滤系统已经不是单一条件判断，而是“列表预过滤 + 详情评估 + 综合评分 + 运行时保护”的组合结构。
2. 安全页处理的核心思路是“检测并暂停，等待人工恢复，再继续运行”，而不是试图绕过验证。
3. `evaluation.mjs`、`runtime-protection.mjs`、`reporting.mjs` 这类新增模块，主要是应用层增强，不是反爬策略失效的直接来源。
4. 真正需要警惕的风险，是文档、共享基线和本地实现之间是否一致，而不是简单把所有新增模块视为风险点。

## 3. 安全页处理机制

### 3.1 目标

安全页处理的目标不是破解验证，而是：

1. 尽早识别安全页
2. 阻止自动化继续在错误页面上执行
3. 保持浏览器和登录态
4. 等待用户手工完成恢复
5. 恢复后继续主流程

### 3.2 检测方式

安全页检测以 URL 特征识别为核心，典型模式包括：

- `security_check=1`
- `_security_check=1`
- `/web/passport/zp/security.html`

这种设计的意义是：

- 不依赖页面文案
- 响应更早
- 更适合在主循环和关键步骤前统一检测

### 3.3 恢复方式

当检测到安全页后，系统进入手工恢复等待流程：

1. 浏览器保持打开
2. 定期轮询当前 URL
3. 一旦离开安全页，等待页面加载完成
4. 尝试保存 cookies 和 storage
5. 返回主循环继续执行

这类方案的优点是稳定，缺点是仍然依赖人工介入。

### 3.4 与主循环的关系

当前整套机制应被理解为一种“可恢复中断”：

- 安全页不是普通失败
- 也不是立即退出的致命错误
- 它属于需要人工恢复后继续推进的阻断态

## 4. 过滤系统设计

### 4.1 分层结构

过滤系统可以拆成四层：

1. 配置层
2. 列表层预过滤
3. 详情层精细评估
4. 运行时保护层

配置主要来自：

- `boss.json`
- 公共配置覆盖
- 运行时组合筛选参数

### 4.2 列表阶段预过滤

列表阶段的目标是快速排除明显不符合条件的职位，减少详情页访问。

常见预过滤条件包括：

- 城市
- 薪资
- 工作经验
- 公司规模
- 公司名称黑名单
- 职位名称 / 职位类型硬排除词
- 无效薪资或无效字段

薪资预过滤采用“岗位薪资区间必须完整落入期望薪资区间”的语义。
例如期望 `9-20K` 时，`12-15K` 通过，`20-40K` 和 `5-10K` 都应跳过，而不是只要两段区间存在交集就放行。

职位名称和职位类型的硬排除词来自 `combinedMatching.excludeKeywords.title` 与 `combinedMatching.excludeKeywords.positionType`。这类排除词不依赖综合评分是否达到阈值，在列表阶段能识别到字段时会直接跳过，详情阶段也会作为硬拒绝原因处理。

对边界词需要谨慎处理。像 `全栈` 这类词不应默认视为负信号，更适合当作中性词处理：不因为出现 `全栈` 就直接拒绝，也不因为出现 `全栈` 就自动加分，最终是否通过仍应由 `AI应用`、`智能体`、`工作流`、`Python`、`后端/平台开发` 等更具体信号决定。

自动打招呼主流程输出 `[AutoChatMonitor]` 结构化日志，用于排查“搜索结果可投递但脚本跳过”的场景。当前记录事件包括 `list_skip`、`detail_evaluation`、`post_evaluation_skip`、`not_greetable_button` 和 `greet_candidate_selected`，可关联关键词、岗位快照、拒绝原因、信号与打招呼按钮状态。

列表阶段的典型输出不是简单 true/false，而是三态语义：

- 直接跳过
- 进入详情页继续判断
- 保留候选

### 4.3 详情页精细评估

详情页评估在列表过滤基础上进一步判断：

- 职位名称
- 职位类型
- 职位描述
- 公司信息
- BOSS 活跃度
- 更完整的薪资和经验信息

这里的核心不是单一字段，而是多个信号叠加后的最终可用性判断。

公司规模过滤复用 `boss.json` 中 `anyCombineRecommendJobFilter.scaleList`。它不只用于推荐/期望来源的页面组合筛选，也会进入运行时评估：搜索来源无法在搜索入口直接套用组合筛选时，列表阶段和详情阶段仍会按同一份规模白名单跳过不符合条件的职位。规模不匹配只做本地跳过，不标记 BOSS 不合适。

### 4.4 综合评分

综合评分匹配是过滤系统的重要增强，主要能力包括：

- include keywords
- exclude keywords
- synonym groups
- field weights
- score threshold
- core field gate（例如要求至少命中 `title` 或 `positionType`）

这使系统从“是否匹配”进一步走向“匹配程度评估”。

当目标岗位类型比较明确时，不应允许仅凭 `description` 命中就放行。更稳妥的策略是：描述命中只能作为加分项，最终仍要求 `title` 或 `positionType` 至少有一个核心字段命中，否则在详情阶段直接拒绝。这可以明显减少“JD 提到 AI，但岗位主体其实是 Android / C# / 泛算法 / 非目标岗”的误放行。

## 5. 组合过滤

### 5.1 目的

组合过滤同时服务于两个目标：

1. 提高筛选覆盖率
2. 减少连续重复的单一查询模式

从功能层看，它用于遍历更多有效组合。  
从运行行为看，它也使交互轨迹更接近人工筛选流程。

### 5.2 典型约束

历史报告中反复出现的组合约束包括：

- 城市：0 或 1 个
- 薪资：0 或 1 个
- 经验：0 到多个
- 学历：0 到多个
- 规模：0 到多个
- 行业：0 到 3 个

这些约束不是随意设定的，而是为了兼顾：

- 页面筛选控件的真实行为
- 组合数量可控
- 查询模式不过于极端

### 5.3 “不限”语义

组合系统会把 `0` 或等价值视为“不限”，并与普通值分开处理。  
这能避免“既不限又限制”的冲突组合。

## 6. 运行时保护

### 6.1 作用

`runtime-protection.mjs` 的主要目标不是替换反爬，而是防止系统在可疑或异常数据上继续盲跑。

其典型职责包括：

- 数据可靠性校验
- 不一致结果计数
- 降级触发
- 严格城市模式保护
- 搜索关键词降级

### 6.2 风险点

运行时保护的主要风险不是方向错误，而是阈值选择：

- 阈值过低会误伤正常结果
- 阈值过高会失去保护意义

因此，这部分应被视为“策略调参区”，而不是单纯的功能正确/错误判断区。

### 6.3 自动开聊页面超时恢复

`packages/geek-auto-start-chat-with-boss/index.mjs` 对 BOSS 页面抖动类错误采用可恢复处理：

- 岗位详情接口等待超时时，跳过当前列表项并继续查找下一个候选
- 打招呼接口等待超时时，先检测是否已进入聊天成功状态；若没有成功迹象，则本地标记当前岗位并继续
- Puppeteer 超时或页面 lifecycle 抖动冒泡到 `mainLoop` 时，关闭当前浏览器并重启浏览器继续运行，不直接退出 worker

这类恢复只覆盖页面等待、接口等待和 lifecycle 抖动，不覆盖明确的运行停止条件，例如今日沟通次数用尽、运行时保护要求停止、手动停止或登录/安全验证需要人工处理。

## 7. 反爬影响评估的统一口径

### 7.1 已统一的结论

几份历史报告在整合后，可以统一成以下口径：

1. 新增分析、评估和保护模块本身不直接破坏 Puppeteer 插件、随机延迟或安全页检测。
2. 综合评分、排斥词、同义词和报告生成属于应用层增强。
3. 如果出现“反爬失效”判断，需要优先核查的是共享基线、部署版本和本地实现是否一致。

### 7.2 应如何表述风险

后续文档中不建议再使用这类模糊表达：

- “新增模块导致反爬失效”
- “所有当前改动都可能破坏反爬”

更准确的说法应是：

- “新增模块本身风险较低，但基线不一致可能导致实际部署版本缺少完整保护能力”

## 8. 当前应维护的正式分析范围

从现在开始，建议把分析类文档分成三类：

### 8.1 正式整合稿

应持续维护：

- `docs/TECHNICAL_ANALYSIS_REPORT.md`

### 8.2 快速参考

适合保留为速查手册：

- `QUICK_REFERENCE_FILTER_SECURITY.md`

如后续需要，也可以迁入 `docs` 后再统一维护。

### 8.3 历史散稿

以下文件可以视为历史分析材料，不再作为主维护稿：

- `ANALYSIS_FILTER_AND_SECURITY.md`
- `ANTI_CRAWLER_IMPACT_ASSESSMENT.md`
- `ANTI_CRAWLER_MODIFICATION_IMPACT.md`
- `TECHNICAL_DEEP_DIVE_IMPLEMENTATION.md`
- `MERGED_TECHNICAL_REPORT.md`
- `CRITICAL_COMMIT_STATUS.md`

这些文件仍可保留，但不应再作为最新结论来源。

## 9. 后续维护规则

为了避免分析报告再次发散，建议后续遵循以下规则：

1. 新增一次性分析时，先写到 `docs/TECHNICAL_ANALYSIS_REPORT.md` 对应章节，尽量不要再在根目录新增同类 `.md`
2. 如果必须产出临时分析稿，完成后应在同一轮中合并回正式整合稿
3. 状态类报告、提交状态、临时核查结果，不应混入正式技术分析文档
4. 正式文档中的结论必须以当前代码为准，而不是以某次对比、某次讨论或某个临时工作树状态为准

## 10. 结论

当前仓库的分析报告已经可以统一收敛到一个稳定结论：

- 过滤、安全页处理、综合评分和运行时保护是同一套系统的不同层次
- 新增分析与保护模块总体上是增强，而不是削弱
- 文档治理的重点，应该从“继续产出更多散稿”转向“维护单一正式整合稿”

## 11. Skill 与 Bridge 根因分析

### 11.1 适用范围

这一节只记录本仓库当前已确认的三类运行问题根因：

1. skill 重复启动不幂等
2. `stop-flow.ps1` 清理不彻底
3. OpenClaw bridge worker 可启动但 RPC 不可用

以下结论基于当前代码，不是推测性 PRD。

### 11.2 重复启动不幂等

当前 `skill/geekgeekrun-flow-runner/scripts/start-*.ps1` 启动的是 Electron 的 user entry 模式：

- `geekAutoStartWithBoss`
- `readNoReplyAutoReminder`
- `bossResumeSync`

这些 user entry 会先连接或拉起 daemon，再通过 `runCommon()` 启动真正受 daemon 管理的 `*Main` worker。

对应入口：

- `packages/ui/src/main/index.ts`
- `packages/ui/src/main/features/run-common.ts`

根因不是 daemon 不做幂等，而是幂等只覆盖了 `*Main` worker，没有覆盖 user entry 包装进程本身。

当前行为链路是：

1. PowerShell 脚本启动一个新的 Electron user entry 进程
2. user entry 调 `launchDaemon()`
3. user entry 调 `runCommon({ mode: '*Main' })`
4. `runCommon()` 只检查 daemon 内是否已有同名 worker
5. 如果已有 worker，则返回 `isAlreadyRunning`
6. 但当前 user entry 进程不会因此主动退出

这会带来两个直接结果：

- 首次启动成功后，user entry 包装进程会残留
- 再次执行同一脚本时，会再产生一个新的 user entry 包装进程

因此，当前“重复启动不幂等”的第一性根因是：

- 代码把 user entry 当作一次性启动器使用
- 但启动成功或检测到已运行后，没有把当前 user entry 明确退出

### 11.3 `stop-flow.ps1` 清理不彻底

这一问题同时来自脚本层和 daemon 语义层，但主根因在 daemon 的 `stop-worker` 实现。

对应代码：

- `packages/pm/daemon.js`
- `skill/geekgeekrun-flow-runner/scripts/stop-flow.ps1`

当前 `stopWorker(workerId)` 的关键行为是：

1. 先把 `workerId` 加入 `stoppedWorkers`
2. 调用 `workerInfo.process.kill('SIGTERM')`
3. 立即从 `workers` 表中删除该 worker

这意味着 daemon 的状态视角和操作系统真实进程退出之间不是强同步关系：

- daemon 很快认为 worker 已停止
- 但 Electron 进程此时可能仍然存活

`stop-flow.ps1` 之后做的只是：

1. 尝试调用 daemon `stop-worker`
2. 固定等待 2 秒
3. 再按命令行模式匹配一次 Electron 进程并强杀

这套补救链路仍然存在两个结构性缺口：

- 只要进程退出慢于脚本等待窗口，就会出现“脚本返回成功但进程仍可见”
- daemon 只能管理 `*Main` worker，无法管理那些不在 daemon `workers` 表里的 user entry 包装进程

因此，当前“停机不彻底”的主根因是：

- daemon 的 `stop-worker` 是“请求退出 + 立即删状态”，不是“等待真实退出后再确认”
- 同时 user entry 包装进程不受 daemon 统一生命周期管理

### 11.4 Bridge worker 可启动但 RPC 不可用

这一问题的核心不在 bridge bootstrap，而在 `bossConversationAgentMain` 内部并发模型。

对应代码：

- `openclaw_api/boss-channel-bridge/scripts/boss-channel-client.mjs`
- `packages/ui/src/main/flow/BOSS_CONVERSATION_AGENT_MAIN/index.ts`

当前 bridge bootstrap 已经具备以下能力：

1. 自动拉起 daemon
2. 自动启动 `bossConversationAgentMain`
3. 等待 worker 注册为可 RPC 目标

但 `bossConversationAgentMain` 的 RPC 处理和主扫描循环共用同一个：

- Puppeteer browser
- `pageMapByName.boss`
- BOSS 聊天页面状态

RPC 处理链路会执行：

- `waitForFunction`
- `evaluate`
- 会话列表定位
- 点击会话
- 等待聊天历史响应

主循环同时也会持续执行：

- 滚动聊天列表
- 点击会话
- 等待历史消息响应
- 保存消息
- 可能发送回复

两条链路之间当前没有：

- 锁
- 单 flight 队列
- bridge 请求期间暂停主循环的机制
- 页面操作的互斥保护

所以当前可观察到的真实状态是：

- daemon 能看到 `bossConversationAgentMain` 正在运行
- worker 也已完成 `worker-rpc-register`
- 但 RPC 请求经常拿不到稳定页面状态
- 最终由 daemon 侧 `worker rpc timeout` 结束请求

因此，当前“bridge worker 能起但 RPC 不可用”的主根因是：

- bridge RPC 和主循环抢占同一个页面会话上下文
- 当前代码没有为这两类操作建立并发控制或状态隔离

### 11.5 `resume-sync` 状态识别的附带问题

`resume-sync` 还有一个附带问题：状态脚本把“残留 launcher”与“真实 main worker 存活”混成了一个 `running`。

对应代码：

- `skill/geekgeekrun-flow-runner/scripts/status-flow.ps1`

当前判定逻辑是：

- 只要 daemon 中存在对应 worker，或匹配到对应模式进程，就返回 `running=true`

这会导致：

- `daemonWorker = null`
- 但只要 user entry 的 `bossResumeSync` launcher 还在
- `running` 仍会显示为 `true`

所以这不是 bridge 问题，而是状态模型把两类运行态混在了一起：

- 真实受控 worker 运行态
- 非受控 launcher 残留态

### 11.6 当前统一结论

这三类问题本质上不是互不相关的散点 bug，而是同一套运行模型中的连续后果：

1. 启动链路没有把 user entry 当作一次性启动器严格回收
2. 停止链路只严格管理 daemon worker，没有完整管理 launcher 包装进程
3. bridge 把 RPC 请求和主扫描循环塞进同一 worker/page，却没有并发隔离

因此后续修复时，不应把它们拆成完全独立的偶发问题，而应按以下口径理解：

- 这是“进程生命周期管理不完整 + 页面并发模型缺失”的组合问题
