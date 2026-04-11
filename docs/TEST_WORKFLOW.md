# 测试流程

## 1. 目的

这份文档定义仓库内统一的测试执行流程。  
模型在进行验证、回归检查和运行类测试时，应默认遵守本流程，而不是临时决定测试方式。

## 2. 核心约束

### 2.1 登录态必须与仓库运行环境一致

测试时必须优先复用仓库当前约定的登录态和运行目录，不要临时切换到无关 profile、无关浏览器目录或一次性手工环境。

默认要求：

- 复用仓库当前使用的 `userDataDir`
- 复用仓库已有的 Cookie / localStorage 持久化机制
- 不额外创建与仓库主流程无关的长期浏览器环境

如果某次测试必须偏离默认登录态，必须在测试报告中明确写出：

- 为什么不能复用现有登录态
- 使用了什么替代环境
- 这种偏离带来的风险

### 2.2 运行时必须与仓库保持一致

测试时应尽量使用仓库现有启动链路、默认配置和 worker/daemon 结构，不要绕开仓库实际运行方式。

默认要求：

- 优先使用仓库已有脚本、IPC、worker 入口和 daemon 链路
- 优先使用仓库默认配置或明确的测试配置补丁
- 不用与正式运行路径不一致的临时手工流程替代正式流程

### 2.3 测试结束必须清理进程

测试完成后，必须关闭本轮启动的守护进程、worker、浏览器进程和相关临时进程，不允许把测试运行态遗留在机器上。

至少应确保：

- 停止本轮启动的 daemon
- 停止本轮启动的 worker
- 关闭本轮启动的浏览器和附属子进程
- 不留下新的长期后台进程

如果因为排障需要保留进程，必须在最终报告里明确说明：

- 保留了哪些进程
- 为什么保留
- 用户下一步需要怎么处理

## 3. 固定执行阶段

每次测试都按以下阶段执行。

### 3.1 Scope

先明确：

- 本次改动改了什么
- 影响哪条主流程
- 需要验证的是直接路径还是回归路径

### 3.2 Impact Check

先检查受影响范围属于哪类：

- UI 页面
- main worker
- IPC
- 配置
- OpenClaw bridge
- 数据库 / migration
- 文档说明

### 3.3 Targeted Verification

先验证直接受影响路径，只测最小闭环。

示例：

- 改 Resume Sync，就先测 Resume Sync 主链路
- 改 Conversation Agent，就先测 worker -> router -> bridge 的主链路
- 改配置读取，就先测默认配置、UI 读写和 runtime 取值

### 3.4 Regression Check

再补测相邻关键路径，避免只测局部。

示例：

- 改 worker 入口，要回归检查 UI 启动按钮和 IPC 绑定
- 改数据库字段，要检查 entity、handler、migration 是否一致
- 改 OpenClaw 配置，要检查默认配置、UI 配置页和 runtime 兼容字段

### 3.5 Cleanup

测试执行完后，必须执行清理：

1. 停掉本轮启动的 daemon / worker
2. 关闭相关浏览器进程
3. 确认没有遗留后台进程

### 3.6 Evidence

最后记录：

- 实际执行了哪些测试
- 没执行哪些测试
- 为什么没执行
- 剩余风险是什么

## 4. 按改动类型的测试矩阵

### 4.1 UI 页面改动

至少检查：

- 页面入口是否还在
- 页面按钮/表单是否还能触发预期动作
- 对应 IPC 是否仍然可达
- 文案或帮助说明是否仍与行为一致

### 4.2 Worker / Main Flow 改动

至少检查：

- `packages/ui/src/main/index.ts` 中入口是否仍正确
- worker 是否可启动
- 状态或退出码是否可回传
- UI 触发路径是否仍可用
- 测试后是否已停止 worker

### 4.3 IPC 改动

至少检查：

- handler 名称是否一致
- renderer 调用方是否同步更新
- main 进程 wiring 是否完整
- 测试后是否清理相关运行态

### 4.4 配置改动

至少检查：

- 默认配置文件
- renderer 配置页
- runtime 读取逻辑
- 兼容字段是否仍有效
- 文档是否同步更新

### 4.5 数据库改动

至少检查：

- entity
- handler
- migration
- 旧数据兼容性风险

### 4.6 文档改动

至少检查：

- 文档是否引用当前真实代码路径
- 文档是否描述当前真实行为
- 旧入口或旧结论是否已被移除或标成历史材料

## 5. 测试报告格式

每次测试结束后，按下面格式输出。

```md
## Test Report

### Scope
- changed area:
- affected flow:

### Environment
- login state reused from:
- runtime path reused from:
- config path:

### Checks Run
- check:
- result:

### Not Run
- check:
- reason:

### Cleanup
- daemon:
- worker:
- browser/process:

### Risks
- risk:
- impact:

### Docs
- updated:
- pending:
```

## 6. 强制说明项

如果本次测试涉及登录态、daemon、worker、浏览器进程，最终报告必须显式写出：

- 是否复用了仓库既有登录态
- 是否复用了仓库既有运行时链路
- 是否已经停止 daemon
- 是否已经停止 worker
- 是否已经关闭浏览器和相关进程

未写这些项，视为测试报告不完整。
