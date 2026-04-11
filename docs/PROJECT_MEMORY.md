# 项目记忆

## 1. 目的

这份文档用于维护仓库的长期项目记忆，作用类似 Claude Code 中的项目记忆。

它只记录高价值、跨任务复用的信息，不记录一次性讨论或临时分析。

## 2. 使用原则

应记录：

- 长期稳定的系统结构
- 关键运行约束
- 容易被误解的实现事实
- 经常复用的入口、路径、启动方式
- 重要兼容性约束

不应记录：

- 临时任务状态
- 一次性 debug 过程
- 可从代码立即看出的低价值细节
- 已经过时但未标记时间范围的结论

## 3. 当前仓库记忆

### 3.1 文档组织

- 主要说明文件统一维护在 `docs/`
- `AGENTS.md` 只作为 harness 入口和导航，不承载详细知识
- 根目录分析型 markdown 已收敛到 `docs/`，不应重新扩散

### 3.2 主要文档入口

- `docs/ANALYSIS_REPORT_INDEX.md`
- `docs/TEST_WORKFLOW.md`
- `docs/TECHNICAL_ANALYSIS_REPORT.md`
- `docs/BOSS_RESUME_UPDATE_PRD.md`
- `docs/OPENCLAW_INTEGRATION.md`

### 3.3 仓库核心区域

- `packages/geek-auto-start-chat-with-boss/`
  BOSS 自动化、过滤、运行时保护、默认配置
- `packages/ui/src/main/flow/`
  worker 入口和主流程编排
- `packages/ui/src/main/features/`
  bridge、router、session store、登录辅助等复用能力
- `packages/ui/src/renderer/src/page/MainLayout/`
  用户配置和任务页面
- `packages/sqlite-plugin/`
  entities、handlers、migrations
- `openclaw_api/`
  OpenClaw bridge 与 flow-runner 对外能力
- `ops/`
  运维脚本和运行环境辅助脚本

### 3.4 当前重点能力

- BOSS 附件简历更新已有正式文档和对应 worker
- OpenClaw 接管 BOSS 会话已有正式文档、worker、bridge、session store 和 UI 配置页
- 过滤、安全页处理、综合评分、运行时保护已有整合技术文档

### 3.5 文档维护约束

- 功能行为变化时，应同步更新对应 `docs/` 文档
- 新的正式说明优先写入现有文档，不优先新增根目录 markdown
- 测试流程统一遵守 `docs/TEST_WORKFLOW.md`

### 3.6 测试记忆

测试时默认要求：

- 复用仓库一致的登录态
- 复用仓库一致的运行时链路
- 优先通过现有 daemon / worker / IPC / 配置入口执行
- 测试结束后关闭本轮启动的 daemon、worker、浏览器和相关进程

### 3.7 当前实现中的重要事实

- `AGENTS.md` 是地图，不是详细说明书
- 正式知识沉淀位置是 `docs/`
- 配置、UI、runtime 读取逻辑和文档需要联动维护
- 测试报告必须说明环境复用和 cleanup 状态
- 自动开聊类任务停止时，可基于 `runRecordId` 从 SQLite 汇总本轮“已查看岗位 / 已打招呼岗位”摘要
- `skill/geekgeekrun-flow-runner` 与 `openclaw_api/geekgeekrun-flow-runner` 的 `stop-flow.ps1` / `stop-all.ps1` 现在也会返回同一批 stop summary，不再只存在于 UI stop 链路
- `auto-chat` worker 会把推荐页 readiness 写入 runtime storage，`status-flow.ps1` 会暴露 `startupReady`，用于区分“worker 已启动”和“岗位页已真正可用”
- `packages/geek-auto-start-chat-with-boss/default-config-file/common-job-condition-config.json` 现在内置常见外包公司黑名单基线，新环境会默认屏蔽典型外包/派遣公司

## 4. 更新规则

更新这份项目记忆时，应遵守：

1. 只写长期有效的信息
2. 每条记忆尽量短
3. 发现已失效内容时，直接改写或删除，不堆积冲突结论
4. 如果一条知识已经有专门文档，项目记忆只保留入口和最关键结论

## 5. 推荐写法

推荐写成：

- 事实
- 约束
- 入口

避免写成：

- 长篇背景说明
- 一次性任务复盘
- 模糊建议
