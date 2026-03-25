# 过滤与安全页面处理 - 快速参考

## 一、安全检测流程图

```
应用启动
   │
   ▼
页面导航/操作 ─► 检测安全页URL
   │             (isSecurityCheckUrl)
   │             /            \
   │         NO /              \ YES
   │          /                 \
   │    继续执行        ┌─────────────────┐
   │                   │ 抛出错误         │
   │                   │ (buildSecurityErr)
   │                   └────────┬────────┘
   │                            │
   └────────────────────────────┼────┐
                                │    │
                          主循环捕获 YES
                          (catch块)  │
                                │    │
                                ▼    │
                     waitForManualSecurityRecovery()
                        │
                        ├─ 暂停自动化流程
                        ├─ 浏览器保持打开
                        ├─ 周期检测 (3s)
                        │  └─ 检查是否离开安全页
                        │
                        ├─ 用户手动完成验证
                        │
                        ├─ 等待页面加载完
                        └─ 保存状态 → 恢复正常流程

   ┌────────────────────────────────────────┐
   │    继续 mainLoop（无缝恢复）          │
   │    - 不改变当前状态                    │
   │    - 不需要重新登录                    │
   │    - 自动检查cookies/localStorage      │
   └────────────────────────────────────────┘
```

## 二、过滤执行流程图

```
职位列表页 → 读取配置
            ├─ boss.json
            ├─ common-config.json
            └─ 全局变量初始化
                │
                ▼
         遍历职位列表
            │
            ├─────────────────────────────────┐
            │                                 │
            ▼                                 ▼
      列表阶段预过滤                    进入详情页
      evaluateJobForListSkip()         │
      │                                │
      ├─ 薪资有效性                    ├─ 属性过滤
      │  (无有效薪资 → SKIP)           │  ├─ 城市匹配
      │                                │  ├─ 薪资范围
      ├─ 城市过滤                      │  └─ 工作经验
      │  ├─ 严格模式                   │
      │  ├─ NO_OP策略                  ├─ 内容过滤
      │  └─ MARK策略                   │  ├─ 职位名称正则
      │                                │  ├─ 职位类型正则
      ├─ 工作经验过滤                  │  └─ 工作描述正则
      │  (逻辑同城市)                  │
      │                                ├─ 综合评分
      ├─ 薪资过滤                      │  ├─ 关键词匹配
      │  (薪资范围与预期比对)          │  ├─ 同义词扩展
      │                                │  └─ 字段加权
      └─ 公司名称黑名单                │
         (正则匹配)                    ├─ BOSS活跃度
                                       │  (时间范围内）
         ┌──────────────────────────┐  │
         │ 返回决策                 │  │
         ├──────────────────────────┤  │
         │ shouldSkip: true/false   │  │
         │ shouldEnterDetail: bool  │──┘
         │ reason: string           │
         └─────────┬────────────────┘
                   │
         ┌─────────┴─────────┐
         │                   │
    shouldSkip=true    shouldSkip=false
    ▼                   ▼
  跳过职位    ┌─ 进入详情页
             │  (执行更细致的评估)
             │
             ├─ eligible: true  → 标记或发消息
             │
             └─ eligible: false → 标记为不合适
                (或根据策略跳过)
```

## 三、过滤维度对比表

| 维度 | 检测位置 | 过滤时机 | 操作选项 | 配置字段 |
|------|---------|---------|--------|---------|
| **城市** | 列表+详情 | 双重检查 | NO_OP / MARK | `expectCityList` |
| **薪资** | 列表+详情 | 双重检查 | NO_OP / MARK | `expectSalary{Low,High}` |
| **工作经验** | 列表+详情 | 双重检查 | NO_OP / MARK | `expectWorkExpList` |
| **学历** | 详情页 | 单次检查 | NO_OP / MARK | 内部映射 |
| **公司规模** | 详情页 | 单次检查 | NO_OP / MARK | 内部映射 |
| **行业** | 组合查询 | 查询时 | 组合轮询 | `anyCombineRecommendJobFilter` |
| **职位名称** | 详情页 | 详情获取后 | 正则匹配 | `expectJobNameRegExpStr` |
| **职位类型** | 详情页 | 详情获取后 | 正则匹配 | `expectJobTypeRegExpStr` |
| **职位描述** | 详情页 | 详情获取后 | 正则匹配 | `expectJobDescRegExpStr` |
| **公司名称** | 列表+详情 | 双重检查 | 黑名单正则 | `blockCompanyNameRegExpStr` |
| **BOSS活跃度** | 详情页 | 详情获取后 | NO_OP / MARK | `markAsNotActiveSelectedTimeRange` |

## 四、标记策略速查表

### 可用策略 (MarkAsNotSuitOp)

```javascript
const MarkAsNotSuitOp = {
  MARK_AS_NOT_SUIT_ON_BOSS: 1,    // 在Boss直聘平台上标记
  MARK_AS_NOT_SUIT_ON_LOCAL: 2,   // 在本地SQLite数据库标记
  NO_OP: 3                         // 无操作，直接跳过
}
```

### 作用范围 (StrategyScopeOptionWhenMarkJobNotMatch)

```javascript
const StrategyScopeOptionWhenMarkJobNotMatch = {
  ALL_JOB: 1,                    // 所有不匹配职位都标记
  ONLY_COMPANY_MATCHED_JOB: 2    // 仅对公司匹配但其他条件不符的职位标记
}
```

### 配置示例

```json
{
  "城市不匹配": {
    "strategy": "MARK_AS_NOT_SUIT_ON_BOSS",
    "scope": "ONLY_COMPANY_MATCHED_JOB",
    "结果": "只给目标公司但城市不符的职位标记，其他城市职位直接跳过"
  },
  
  "薪资不符": {
    "strategy": "NO_OP",
    "scope": "N/A",
    "结果": "直接跳过，不进入详情页，不标记"
  },
  
  "职位不符": {
    "strategy": "MARK_AS_NOT_SUIT_ON_LOCAL",
    "scope": "ALL_JOB",
    "结果": "所有职位内容不符的都在本地标记（不在Boss上标记）"
  }
}
```

## 五、安全页面检测点

### 检测的三种URL模式

```javascript
// 模式1: 查询参数中的 security_check
https://www.zhipin.com/any/path?security_check=1
https://www.zhipin.com/any/path&security_check=1

// 模式2: 下划线版本的查询参数
https://www.zhipin.com/any/path?_security_check=1
https://www.zhipin.com/any/path&_security_check=1

// 模式3: 完整安全页面路径
https://www.zhipin.com/web/passport/zp/security.html
```

### 检测触发点

| 位置 | 函数 | 说明 |
|------|------|------|
| **登录后** | `launch-bosszhipin-login-page-with-preload-extension/index.mjs` | cookie写入前检测 |
| **推荐页加载** | `waitForRecommendPageReady()` | 页面就绪前检测 |
| **主循环** | `throwIfSecurityCheckTriggered()` | 操作前定期检测 |

### 恢复状态保存

```javascript
// 离开安全页后自动执行
await storeStorage(page)  // 同步保存：
                          // - cookies
                          // - localStorage
                          // - sessionStorage
```

## 六、组合过滤约束规则

### 各维度的组合限制

```
cityList        ► 最多1个（0或1）
salaryList      ► 最多1个（0或1）
experienceList  ► 0~N个（任意组合）
degreeList      ► 0~N个（任意组合）
scaleList       ► 0~N个（任意组合）
industryList    ► 0~3个（最多3个）
```

### 示例组合

```javascript
// 配置
const selectedFilters = {
  cityList: [10018],           // 深圳
  salaryList: [110120],        // 12-15k
  experienceList: [101, 102],  // 1-3年, 3-5年
  degreeList: [],              // 不限
  scaleList: [10],             // 少于50人
  industryList: [10006, 10011] // 互联网, IT
}

// 生成的有效组合数 = 1 × 1 × 2 × 1 × 1 × 2 = 4
// 组合1: 深圳, 12-15k, 1-3年, 不限, 少于50人, 互联网
// 组合2: 深圳, 12-15k, 1-3年, 不限, 少于50人, IT
// 组合3: 深圳, 12-15k, 3-5年, 不限, 少于50人, 互联网
// 组合4: 深圳, 12-15k, 3-5年, 不限, 少于50人, IT
```

## 七、常见配置场景

### 场景1: 严格筛选（很少打扰）

```json
{
  "expectCityList": ["深圳"],
  "expectSalaryLow": 20,
  "expectSalaryHigh": 50,
  "expectWorkExpList": ["3-5年", "5-10年"],
  "blockCompanyNameRegExpStr": "(国企|事业单位|外包)",
  "expectJobNameRegExpStr": "^(Java|Go|Rust|Python).*开发",
  
  "expectCityNotMatchStrategy": 3,         // NO_OP: 直接跳过
  "expectSalaryNotMatchStrategy": 3,       // NO_OP: 直接跳过
  "expectWorkExpNotMatchStrategy": 3,      // NO_OP: 直接跳过
  "blockCompanyNameRegMatchStrategy": 3,   // NO_OP: 直接跳过
  
  "cityMode": "strict"                     // 严格模式，有效性第一遍检查
}

/* 结果:
   - 大量职位在列表页被过滤掉（不进详情）
   - 较少的消息发送
   - 更精准的目标匹配
 */
```

### 场景2: 宽松筛选（多尝试机会）

```json
{
  "expectCityList": [],  // 不限城市
  "expectSalaryLow": 10,
  "expectSalaryHigh": 200,
  "expectWorkExpList": [],  // 不限经验
  
  "expectCityNotMatchStrategy": 3,    // 城市不符直接跳
  "expectSalaryNotMatchStrategy": 3,  // 薪资不符直接跳
  "jobNotMatchStrategy": 1,           // 职位不符则标记在Boss
  
  "cityMode": "soft"  // 柔和模式
}

/* 结果:
   - 大量职位进入详情页评估
   - 更多可能性
   - 更多的消息发送
 */
```

### 场景3: 智能投递（平衡）

```json
{
  "expectCityList": ["深圳", "广州"],
  "expectSalaryLow": 15,
  "expectSalaryHigh": 60,
  "expectWorkExpList": ["1-3年", "3-5年", "5-10年"],
  
  "expectCityNotMatchStrategy": 1,                    // 标记在Boss
  "strategyScopeOptionWhenMarkJobCityNotMatch": 2,   // 仅公司匹配职位
  
  "blockCompanyNameRegExpStr": "(日企|韩企)",
  "blockCompanyNameRegMatchStrategy": 2,              // 在本地标记
  
  "jobDetailRegExpMatchLogic": 2,  // SOME: 至少一个正则匹配即可
  "expectJobNameRegExpStr": "(后端|全栈|架构)",
  
  "autoReminder": { /* 自动提醒配置 */ }
}

/* 结果:
   - 过滤严格但给公司机会（标记而非跳过）
   - 职位名称相关就给机会
   - 智能提醒跟进
 */
```

## 八、错误恢复决策树

```
发生异常
   │
   ├─ "SECURITY_CHECK_TRIGGERED"
   │  │
   │  ├─ 打印错误日志
   │  ├─ 调用 waitForManualSecurityRecovery()
   │  └─ continue (重试主循环)
   │
   ├─ "ACCESS_IS_DENIED"
   │  │
   │  └─ 退出进程 (exit code: 2)
   │     原因: IP被封或账号被限制，无法恢复
   │
   ├─ "Timed out waiting for selector"
   │  │
   │  └─ 退出进程 (exit code: 3)
   │     原因: 页面布局已变化，继续可能有问题
   │
   └─ 其他异常
      │
      ├─ 关闭浏览器
      ├─ 打印错误
      ├─ 等待重启间隔 (rerunInterval)
      └─ 重新启动浏览器
```

## 九、配置文件结构

```
boss.json
├─ 过滤类配置
│  ├─ expectCityList (城市列表)
│  ├─ expectSalaryLow/High (薪资范围)
│  ├─ expectWorkExpList (工作经验)
│  └─ ...
│
├─ 策略配置
│  ├─ expectCityNotMatchStrategy (城市不符时的行为)
│  ├─ expectSalaryNotMatchStrategy (薪资不符时的行为)
│  └─ ...
│
├─ 范围配置
│  ├─ strategyScopeOptionWhenMarkJobCityNotMatch (标记范围)
│  └─ ...
│
├─ 正则配置
│  ├─ expectJobNameRegExpStr
│  ├─ expectJobTypeRegExpStr
│  ├─ expectJobDescRegExpStr
│  ├─ jobDetailRegExpMatchLogic (EVERY/SOME)
│  └─ blockCompanyNameRegExpStr
│
├─ 组合过滤配置
│  ├─ combineRecommendJobFilterType (ANY/STATIC)
│  ├─ anyCombineRecommendJobFilter (动态组合)
│  ├─ staticCombineRecommendJobFilterConditions (静态组合)
│  └─ isSkipEmptyConditionForCombineRecommendJobFilter
│
├─ 其他
│  ├─ jobSourceList (职位来源: 推荐/自主/搜索)
│  ├─ autoReminder (自动提醒设置)
│  └─ fieldsForUseCommonConfig (公共配置字段覆盖)
```

## 十、调试技巧

### 查看当前过滤条件

代码中实现了详细日志：
```
console.log('current filter condition----')
console.log(`城市：`, condition.length === 0 ? '不限' : condition.map(...).join('，'))
console.log(`薪资待遇：`, ...)
console.log(`工作经验：`, ...)
console.log(`学历要求：`, ...)
console.log(`公司行业：`, ...)
console.log(`公司规模：`, ...)
console.log('----------------------------')
```

### 跟踪过滤决策

**列表阶段**:
```javascript
skipInfo.reason = [
  'invalid_salary',
  'strict_city_not_match',
  'city_not_match_no_op',
  'city_not_match_need_mark',
  'work_exp_not_match_no_op',
  'work_exp_not_match_need_mark',
  'salary_not_match_no_op',
  'salary_not_match_need_mark',
  'company_name_blocked_need_mark'
]
```

**详情页**:
```javascript
reasons = [
  'companyName',
  'active',
  'city',
  'workExp',
  'jobDetail',
  'salary',
  'exclusionKeyword',
  'combinedScoreBelowThreshold'
]
```

### 监控安全页检测

监听console输出：
- `[SecurityCheck] Security page is detected...` 
- `[SecurityCheck] Manual recovery is completed...`

