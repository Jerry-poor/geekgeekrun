# 仓库过滤和安全页处理分析

> 对比最新remote仓库，分析原始实现的过滤机制和安全页面处理解决方案

## 一、安全页面处理机制（Security Check Handling）

### 1.1 安全检测核心实现

**位置**: [packages/geek-auto-start-chat-with-boss/index.mjs](packages/geek-auto-start-chat-with-boss/index.mjs#L101-L157)

#### 安全页面URL检测
```javascript
function isSecurityCheckUrl(url) {
  return /[_?&]security_check=1/.test(url)
    || /[?&]_security_check=1/.test(url)
    || /\/web\/passport\/zp\/security\.html/.test(url)
}
```

**检测机制**：识别三种平台安全验证页面模式
- `security_check=1` 参数检测
- `_security_check=1` 参数检测  
- `/web/passport/zp/security.html` 路径检测

#### 错误构建与抛出
```javascript
function buildSecurityCheckError(url, tag) {
  const tagText = tag ? ` (${tag})` : ''
  return new Error(`SECURITY_CHECK_TRIGGERED${tagText}: ${url}`)
}

function throwIfSecurityCheckTriggered(tag) {
  const currentUrl = page?.url?.() ?? ''
  if (!isSecurityCheckUrl(currentUrl)) {
    return
  }
  throw buildSecurityCheckError(currentUrl, tag)
}
```

**特点**：
- 在任何可能触发安全验证的步骤前抛出错误
- 标记错误源位置便于debug
- url作为错误信息保存

### 1.2 手动恢复机制（Manual Recovery）

**位置**: [packages/geek-auto-start-chat-with-boss/index.mjs](packages/geek-auto-start-chat-with-boss/index.mjs#L120-L145)

```javascript
export async function waitForManualSecurityRecovery({
  tag,
  checkIntervalMs = 3000,
} = {}) {
  const tagText = tag ? ` (${tag})` : ''
  console.warn(`[SecurityCheck${tagText}] Security page is detected. Browser will stay open until manual recovery is completed.`)
  
  while (true) {
    // 1. 检查浏览器是否关闭
    if (!page || page.isClosed()) {
      throw new Error(`SECURITY_CHECK_RECOVERY_PAGE_CLOSED${tagText}`)
    }
    
    // 2. 检查是否离开安全页面
    const currentUrl = page.url()
    if (!isSecurityCheckUrl(currentUrl)) {
      // 3. 等待页面加载完成
      await page.waitForFunction(() => {
        return document.readyState === 'complete'
      }, { timeout: 10 * 1000 }).catch(() => void 0)
      
      console.log(`[SecurityCheck${tagText}] Manual recovery is completed, resuming from ${page.url()}.`)
      
      // 4. 保存恢复后的存储数据
      await storeStorage(page).catch(() => void 0)
      return
    }
    
    // 5. 定期轮询检查（默认3秒一次）
    await sleep(checkIntervalMs)
  }
}
```

**工作原理**：
1. **暂停自动化流程** - 浏览器保持打开状态
2. **周期检测离开** - 每3秒检查一次是否离开安全页面
3. **等待页面就绪** - 确保新页面完全加载
4. **保存状态恢复** - 存储cookies和localStorage支持后续操作
5. **优雅恢复** - 人工完成安全验证后自动恢复

### 1.3 集成到主循环中

**位置**: [packages/run-core-of-geek-auto-start-chat-with-boss/main.mjs](packages/run-core-of-geek-auto-start-chat-with-boss/main.mjs#L104-L110)

```javascript
if (err.message.includes('SECURITY_CHECK_TRIGGERED')) {
  console.error(err.message)
  await waitForManualSecurityRecovery({
    tag: 'mainLoopFallback'
  })
  continue  // 重试循环
}
```

**策略**：
- 捕获安全验证错误
- 激活手动恢复等待
- 错误恢复后continue重试，不中止整个流程

### 1.4 登录阶段安全检测

**位置**: [packages/launch-bosszhipin-login-page-with-preload-extension/index.mjs](packages/launch-bosszhipin-login-page-with-preload-extension/index.mjs#L95-L120)

```javascript
if (page.url().startsWith('https://www.zhipin.com/web/common/security-check.html')) {
  await page.waitForNavigation({
    timeout: 0,  // 无限等待
  })
}
```

**特点**：
- 登录后直接检测安全检查页面
- 无限等待导航（等待用户在安全页完成操作）

---

## 二、过滤机制实现（Filtering System）

### 2.1 过滤维度设计

**配置位置**: [packages/geek-auto-start-chat-with-boss/default-config-file/boss.json](packages/geek-auto-start-chat-with-boss/default-config-file/boss.json)

支持的过滤维度：

| 维度 | 配置字段 | 说明 |
|------|--------|------|
| **城市** | `expectCityList` | 目标工作城市 |
| **薪资** | `expectSalaryLow`, `expectSalaryHigh` | 薪资范围 |
| **工作经验** | `expectWorkExpList` | 要求工作年限 |
| **学历** | 内部处理 | 学位要求 |
| **公司规模** | 内部处理 | 公司员工数 |
| **行业** | 组合过滤 | 公司所属行业 |
| **公司名称** | `blockCompanyNameRegExpStr` | 黑名单正则匹配 |
| **职位名称** | `expectJobNameRegExpStr` | 职位标题正则匹配 |
| **职位类型** | `expectJobTypeRegExpStr` | 岗位类型正则匹配 |
| **职位描述** | `expectJobDescRegExpStr` | 工作内容正则匹配 |

### 2.2 列表阶段预过滤（List-Stage Pre-filter）

**位置**: [packages/geek-auto-start-chat-with-boss/evaluation.mjs](packages/geek-auto-start-chat-with-boss/evaluation.mjs#L480-L625)

```javascript
export function evaluateJobForListSkip (jobListItem, config) {
  const skipInfo = {
    shouldSkip: false,        // 是否跳过（快速过滤）
    reason: null,
    shouldEnterDetail: false  // 进入详情页再处理
  }
  
  // 1. 薪资有效性检查
  const salaryData = parseSalary(jobListItem.salaryDesc)
  if (!salaryData.high || !salaryData.low) {
    skipInfo.shouldSkip = true
    skipInfo.reason = 'invalid_salary'
    return skipInfo
  }
  
  // 2. 严格城市过滤（如果启用）
  if (cityMode === 'strict' && 
      expectCityList.length &&
      !expectCityList.includes(jobListItem.cityName)) {
    skipInfo.shouldSkip = true
    skipInfo.reason = 'strict_city_not_match'
    return skipInfo
  }
  
  // 3. 城市过滤策略判断
  // 策略1: NO_OP - 直接跳过
  if (expectCityNotMatchStrategy === MarkAsNotSuitOp.NO_OP && 
      expectCityList.length &&
      !expectCityList.includes(jobListItem.cityName)) {
    skipInfo.shouldSkip = true
    return skipInfo
  }
  
  // 策略2: 标记后跳过 - 进入详情页标记为不合适
  if ([MarkAsNotSuitOp.MARK_AS_NOT_SUIT_ON_BOSS,
       MarkAsNotSuitOp.MARK_AS_NOT_SUIT_ON_LOCAL].includes(expectCityNotMatchStrategy) &&
      expectCityList.length &&
      !expectCityList.includes(jobListItem.cityName)) {
    skipInfo.shouldEnterDetail = true
    skipInfo.reason = 'city_not_match_need_mark'
    return skipInfo
  }
  
  // 4. 工作经验过滤（逻辑同城市）
  // ... 相同模式
  
  // 5. 薪资过滤
  const isSalaryFilterEnabled = expectSalaryLow || expectSalaryHigh
  if (expectSalaryNotMatchStrategy === MarkAsNotSuitOp.NO_OP &&
      isSalaryFilterEnabled) {
    const salaryCheckResult = checkIfSalarySuit(jobListItem.salaryDesc, config)
    if (!salaryCheckResult.suit) {
      skipInfo.shouldSkip = true
      skipInfo.reason = 'salary_not_match_no_op'
      return skipInfo
    }
  }
  
  // 6. 公司名称黑名单过滤
  if (blockCompanyNameRegExp &&
      blockCompanyNameRegExp.test(jobListItem.brandName?.toLowerCase?.() ?? '') &&
      [MarkAsNotSuitOp.MARK_AS_NOT_SUIT_ON_BOSS,
       MarkAsNotSuitOp.MARK_AS_NOT_SUIT_ON_LOCAL].includes(blockCompanyNameRegMatchStrategy)) {
    skipInfo.shouldEnterDetail = true
    skipInfo.reason = 'company_name_blocked_need_mark'
    return skipInfo
  }
  
  return skipInfo
}
```

**过滤策略类型** (`MarkAsNotSuitOp` enum):

```typescript
export enum MarkAsNotSuitOp {
  MARK_AS_NOT_SUIT_ON_BOSS = 1,      // 在平台上标记为不合适
  MARK_AS_NOT_SUIT_ON_LOCAL = 2,     // 在本地标记为不合适  
  NO_OP = 3                           // 无操作，直接跳过
}
```

**标记范围策略** (`StrategyScopeOptionWhenMarkJobNotMatch`):

```typescript
export enum StrategyScopeOptionWhenMarkJobNotMatch {
  ALL_JOB = 1,                    // 所有不匹配的职位都标记
  ONLY_COMPANY_MATCHED_JOB = 2    // 仅标记公司匹配的职位
}
```

### 2.3 组合过滤（Combined Filter）

**位置**: [packages/geek-auto-start-chat-with-boss/combineCalculator.mjs](packages/geek-auto-start-chat-with-boss/combineCalculator.mjs#L1-L100)

#### 组合约束规则
```javascript
export function* combineFiltersWithConstraintsGenerator(selectedFilters) {
  const { cityList, salaryList, experienceList, degreeList, 
          scaleList, industryList } = selectedFilters;

  // 生成符合限制条件的组合
  const cityComb = combineWithZero(cityList, 0, 1)           // 城市：0-1个
  const salaryComb = combineWithZero(salaryList, 0, 1)       // 薪资：0-1个
  const experienceComb = combineWithZero(experienceList, 0, experienceList.length)  // 经验：0个或更多
  const degreeComb = combineWithZero(degreeList, 0, degreeList.length)  // 学历：0个或更多
  const scaleComb = combineWithZero(scaleList, 0, scaleList.length)  // 规模：0个或更多
  const industryComb = combineWithZero(industryList, 0, 3)   // 行业：0-3个

  // 通过迭代生成所有组合
  for (const city of cityComb) {
    for (const salary of salaryComb) {
      for (const experience of experienceComb) {
        for (const degree of degreeComb) {
          for (const scale of scaleComb) {
            for (const industry of industryComb) {
              yield {
                cityList: city,
                salaryList: salary,
                experienceList: experience,
                degreeList: degree,
                scaleList: scale,
                industryList: industry
              }
            }
          }
        }
      }
    }
  }
}
```

**核心特性**：

1. **特殊零值处理** (`combineWithZero`):
   - 过滤条件中的 `0` 值代表"不限"
   - `0` 不参与正常组合生成，但可单独表示"不限"选项

2. **维度间的约束**:
   - 城市、薪资：最多选1个（或不限）
   - 经验、学历、规模：可选0个或多个
   - 行业：最多选3个

3. **组合生成策略**:
   - 逐维度组合
   - 形成所有有效的组合序列
   - 用于轮流查询来源，规避反爬虫

### 2.4 详情页评估

**位置**: [packages/geek-auto-start-chat-with-boss/evaluation.mjs](packages/geek-auto-start-chat-with-boss/evaluation.mjs#L1-L200)

```javascript
export function createEvaluationConfig ({
  expectCityList = [],
  expectCityNotMatchStrategy = MarkAsNotSuitOp.NO_OP,
  strategyScopeOptionWhenMarkJobCityNotMatch = StrategyScopeOptionWhenMarkJobNotMatch.ONLY_COMPANY_MATCHED_JOB,
  
  expectSalaryLow = null,
  expectSalaryHigh = null,
  expectSalaryCalculateWay = SalaryCalculateWay.MONTH_SALARY,
  expectSalaryNotMatchStrategy = MarkAsNotSuitOp.NO_OP,
  
  expectWorkExpList = [],
  expectWorkExpNotMatchStrategy = MarkAsNotSuitOp.NO_OP,
  
  // 正则匹配（详情页内容）
  expectJobNameRegExpStr = '',
  expectJobTypeRegExpStr = '',
  expectJobDescRegExpStr = '',
  jobDetailRegExpMatchLogic = JobDetailRegExpMatchLogic.EVERY,  // EVERY或SOME
  
  // 公司黑名单
  blockCompanyNameRegExp = null,
  blockCompanyNameRegMatchStrategy = MarkAsNotSuitOp.NO_OP,
  
  // BOSS活跃度
  markAsNotActiveSelectedTimeRange = 7,
  jobNotActiveStrategy = MarkAsNotSuitOp.NO_OP,

  // 严格城市模式
  cityMode = 'soft',

  // 综合匹配（新特性）
  combinedMatching = null
} = {}) {
  return { /* 返回配置对象 */ }
}
```

**职位内容匹配逻辑**:

```typescript
export enum JobDetailRegExpMatchLogic {
  EVERY = 1,  // 所有正则都必须匹配（严格）
  SOME = 2    // 至少一个正则匹配（宽松）
}
```

### 2.5 综合评分匹配（Combined Matching）

**位置**: [packages/geek-auto-start-chat-with-boss/evaluation.mjs](packages/geek-auto-start-chat-with-boss/evaluation.mjs#L150-250)

```javascript
export function computeCombinedMatchScore (jobInfo, combinedMatchingConfig, regexTestResult) {
  const {
    includeKeywords = {},
    excludeKeywords = {},
    synonymGroups = [],
    fieldWeights = { title: 1, positionType: 1, description: 1, regex: 0.5 }
  } = combinedMatchingConfig

  // 支持同义词扩展
  function expandWithSynonyms (term, synonymGroups) {
    const expanded = new Set([term])
    for (const group of synonymGroups) {
      if (group.map(s => s?.toLowerCase()).includes(term.toLowerCase())) {
        for (const synonym of group) {
          expanded.add(synonym)
        }
      }
    }
    return Array.from(expanded)
  }

  // 检查排斥关键词
  function checkExclusionKeywords (excludeKeywords, text) {
    for (const keyword of excludeKeywords) {
      if (text.toLowerCase().includes(keyword.trim().toLowerCase())) {
        return keyword
      }
    }
    return null
  }

  // 返回含排斥信息和评分的结果
  return {
    score: /* 计算的综合分数 */,
    exclusionHit: /* 触发的排斥关键词 */,
    exclusionDetail: /* 详细信息 */,
    signals: /* 匹配信号 */
  }
}
```

**新特性支持**：
- 同义词分组处理（如"Java"="核心竞争力的Java"）
- 字段加权（标题、类别、描述权重不同）
- 排斥关键词检查
- 评分计算

### 2.6 UI中的过滤设置

**位置**: [packages/geek-auto-start-chat-with-boss/index.mjs](packages/geek-auto-start-chat-with-boss/index.mjs#L800-1100)

```javascript
async function setFilterCondition(selectedFilters) {
  const {
    cityList = [],
    salaryList = [],
    experienceList = [],
    degreeList = [],
    scaleList = [],
    industryList = []
  } = selectedFilters

  // 1. 城市过滤 - 通过城市选择对话框
  if (placeholderText === '城市') {
    const onPageSelectedCity = filterDropdownCssList.includes('active') 
      ? (await filterDropdownProxy.evaluate(el => el.textContent.trim())) 
      : null
    if (currentFilterConditions.length) {
      await filterDropdownProxy?.click()
      // 选择城市逻辑...
    }
  }
  
  // 2. 其他维度（薪资、经验、学历、行业、规模）
  else {
    const optionKaPrefix = optionKaPrefixes[i]
    
    if (!currentFilterConditions.length) {
      // 选择"不限"
      const buxianOptionElProxy = await page.$(
        `.page-jobs-main .filter-condition-inner [ka="${optionKaPrefix}0"]`
      )
      await buxianOptionElProxy.click()
    } else {
      // 1. 取消已勾选但不在当前过滤条件中的选项
      // 2. 勾选在当前过滤条件中但未勾选的选项
      // 3. 保持已勾选且在条件中的选项不变
    }
  }
}
```

**UI操作特点**：
- 自动展开/收起过滤器下拉菜单
- 选择性勾选（避免不必要的点击）
- 处理城市选择对话框特殊流程
- 行业选择特殊处理（由于选项ID映射差异）

---

## 三、从配置到执行的流程

### 3.1 配置读取链

```
boss.json（用户配置）
  ↓ ↓ ↓
commonJobConditionConfig 
（公共配置[可选覆盖]）
  ↓ ↓ ↓
内存变量（全局使用）
  ↓
过滤/评估函数调用
  ↓
页面UI自动化设置
  ↓
筛选职位列表
```

### 3.2 城市过滤示例（配置→执行）

**配置**:
```json
{
  "expectCityList": ["深圳", "广州", "香港"],
  "expectCityNotMatchStrategy": 3,     // NO_OP - 直接跳过
  "cityMode": "strict"                  // 严格模式
}
```

**执行流程**:

```
1. 遍历职位列表
   ↓
2. 调用 evaluateJobForListSkip()
   ├─ 城市严格模式检查
   │  └─ 不在["深圳", "广州", "香港"]中 → shouldSkip=true ✗
   │
   ├─ NO_OP策略检查  
   │  └─ 不在列表中 → shouldSkip=true ✗
   │
   └─ 返回 { shouldSkip: true, reason: 'strict_city_not_match' }
   
3. 跳过此职位（不进入详情页）
```

### 3.3 薪资过滤示例

**配置**:
```json
{
  "expectSalaryLow": 10,
  "expectSalaryHigh": 100,
  "expectSalaryCalculateWay": 1,        // MONTH_SALARY
  "expectSalaryNotMatchStrategy": 3      // NO_OP
}
```

**执行流程**:

```
1. parseSalary("15k-25k") 
   → { low: 15, high: 25 }
   
2. isSalaryFilterEnabled = true (10 || 100)
   
3. checkIfSalarySuit("15k-25k", config)
   └─ 薪资范围 [15, 25] 与预期 [10, 100] 有交集
      → suit: true ✓
      
4. 返回 { shouldSkip: false } → 进入详情页
```

---

## 四、错误处理与恢复策略

### 4.1 错误类型

| 错误类型 | 触发条件 | 处理策略 |
|---------|---------|--------|
| `SECURITY_CHECK_TRIGGERED` | 检测到安全验证页面 | 暂停→手动等待→恢复→重试 |
| `ACCESS_IS_DENIED` | IP被封禁或账号被限制 | 退出（EXIT_CODE: 2） |
| `Timed out waiting for selector` | 页面布局变化 | 退出（EXIT_CODE: 3） |
| `SECURITY_CHECK_RECOVERY_PAGE_CLOSED` | 安全恢复期间浏览器关闭 | 抛出异常结束 |

### 4.2 主循环错误处理

**位置**: [packages/run-core-of-geek-auto-start-chat-with-boss/main.mjs](packages/run-core-of-geek-auto-start-chat-with-boss/main.mjs#L90-L130)

```javascript
try {
  await mainLoop(initOptions)
} catch (err) {
  if (err.message.includes('ACCESS_IS_DENIED')) {
    process.exit(AUTO_CHAT_ERROR_EXIT_CODE.ACCESS_IS_DENIED)
    break
  }
  if (err.message.includes('SECURITY_CHECK_TRIGGERED')) {
    console.error(err.message)
    await waitForManualSecurityRecovery({
      tag: 'mainLoopFallback'
    })
    continue  // 重试！
  }
  if (err.message.includes('Timed out waiting for any selector')) {
    console.error('Page layout appears to have changed. Exiting.')
    process.exit(AUTO_CHAT_ERROR_EXIT_CODE.PAGE_LAYOUT_CHANGED)
    break
  }
  closeBrowserWindow?.()
  console.error(err)
  console.log(`An internal error is caught, browser will be restarted in ${rerunInterval}ms.`)
  await sleep(rerunInterval)
}
```

---

## 五、反爬虫对策

### 5.1 使用puppeteer插件

**位置**: [packages/geek-auto-start-chat-with-boss/index.mjs](packages/geek-auto-start-chat-with-boss/index.mjs#L150-180)

```javascript
async function initPuppeteer() {
  const [puppeteer, StealthPlugin, LaodengPlugin, AnonymizeUaPlugin] = 
    await Promise.all([
      import('puppeteer-extra'),
      import('puppeteer-extra-plugin-stealth'),
      import('@geekgeekrun/puppeteer-extra-plugin-laodeng'),
      import('puppeteer-extra-plugin-anonymize-ua')
    ])
  
  // 使用反检测插件
  puppeteer.use(StealthPlugin())        // 隐藏自动化特征
  puppeteer.use(LaodengPlugin())        // 中文支持+反爬虫
  puppeteer.use(AnonymizeUaPlugin({ makeWindows: false }))  // 伪装UA
  
  return { puppeteer, StealthPlugin, LaodengPlugin, AnonymizeUaPlugin }
}
```

**插件作用**:
- `stealth`: 隐藏`navigator.webdriver`等自动化特征
- `laodeng`: 中文化+额外反爬虫对策
- `anonymize-ua`: 伪装User-Agent

### 5.2 组合过滤轮询

通过生成不同的过滤组合来轮流请求，避免同一查询条件重复请求被识别为爬虫：

```javascript
for (const filterComb of combineFiltersWithConstraintsGenerator(selectedFilters)) {
  await setFilterCondition(filterComb)
  // 执行动作...
  await sleepWithRandomDelay(随机延迟)  // 人类化延迟
}
```

### 5.3 人类化延迟

```javascript
import { sleepWithRandomDelay } from '@geekgeekrun/utils/sleep.mjs'

// 在敏感操作前后添加随机延迟
await sleepWithRandomDelay(2000)  // 2000ms ± 随机值
```

---

## 六、最新改进（对比分析）

### 6.1 新特性调查表

| 特性 | 状态 | 位置 |
|------|------|------|
| **综合评分匹配** | ✓ 已实现 | `evaluation.mjs#L150` |
| **同义词组件** | ✓ 已实现 | `evaluation.mjs#L155` |
| **字段加权评分** | ✓ 已实现 | `evaluation.mjs#L168` |
| **排斥关键词系统** | ✓ 已实现 | `evaluation.mjs#L185` |
| **组合过滤约束** | ✓ 已实现 | `combineCalculator.mjs` |
| **严格城市模式** | ✓ 已实现 | `evaluation.mjs#L516` |

### 6.2 关键改进点

1. **多维度过滤**
   - 从简单城市+薪资 → 6个维度组合过滤
   - 支持正则匹配职位名称/类型/描述

2. **灵活标记策略**
   - 支持3种标记策略（在Boss、本地、无操作）
   - 支持条件化作用范围（全部职位 vs 仅公司匹配职位）

3. **综合评分**
   - 支持关键词权重
   - 同义词扩展
   - 排斥词检查

4. **安全恢复**
   - 温和处理安全验证（等待用户手动完成）
   - 完整的错误分类和处理
   - 支持主循环重试

---

## 七、总结

### 核心设计模式

```
┌─────────────────────────────────────┐
│      用户配置（boss.json）          │
└────────────┬────────────────────────┘
             │
             ▼
┌─────────────────────────────────────┐
│   列表阶段预过滤                    │
│  (evaluateJobForListSkip)           │
│  ├─ 快速拒绝（shouldSkip）          │
│  └─ 进入详情（shouldEnterDetail）  │
└────────────┬────────────────────────┘
             │
             ▼
┌─────────────────────────────────────┐
│   详情页过滤评估                    │
│  ├─ 基础属性过滤（城市、薪资等）   │
│  ├─ 内容匹配（正则）               │
│  └─ 综合评分（关键词+权重）        │
└────────────┬────────────────────────┘
             │
             ▼
┌─────────────────────────────────────┐
│   执行操作                          │
│  ├─ 发送消息给HR                    │
│  ├─ 标记为不合适                    │
│  └─ 保存到记录                      │
└─────────────────────────────────────┘
```

### 安全机制特点

- **检测早**：运行前、页面加载后立即检测
- **反应快**：建立明确的安全错误信号
- **恢复柔和**：等待用户完成而不是堆砌破解技巧
- **可恢复**：错误后自动重连和恢复

### 过滤系统优势

- **多维度**：6个主要维度，支持组合
- **灵活**：支持多种操作模式和作用范围
- **智能**：支持正则、评分、同义词等高级特性
- **可配置**：完全通过JSON配置，无需改代码

