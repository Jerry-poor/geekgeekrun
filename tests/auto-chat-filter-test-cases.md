# Auto Chat Filter Test Cases

## Purpose

This document defines scenario-based test cases and test requirements for the BOSS auto-chat filtering flow.

The focus is:

- title-based hard rejection
- company blacklist rejection
- salary filtering behavior
- common-config and boss-config consistency
- search-mode regression checks

## Scope

These cases target the filtering path used by:

- `packages/geek-auto-start-chat-with-boss/index.mjs`
- `packages/geek-auto-start-chat-with-boss/evaluation.mjs`
- `packages/ui/src/main/flow/OPEN_SETTING_WINDOW/ipc/index.ts`
- `packages/ui/src/renderer/src/page/MainLayout/GeekAutoStartChatWithBoss/index.vue`

## Definitions

- `title`: `jobName`
- `position type`: `positionName`
- `JD`: job description text
- `eligible`: whether the job is allowed to proceed to chat startup
- `skip`: viewed and rejected before chat startup

## Test Requirements

1. Title filters must be treated as hard rejection gates.
2. Position-type filters must not be confused with JD text filters.
3. JD may contain permissive tech words like `Java`, `Python`, `Go`, `前端`, `运维`, `技术支持` without causing automatic rejection by themselves.
4. Title blacklist and position-type blacklist must still reject matching jobs even when JD contains valid AI keywords such as `Agent`, `LLM`, `RAG`, or `AI应用`.
5. When `fieldsForUseCommonConfig` enables a shared field, UI display, UI save, and runtime evaluation must all use the same effective value.
6. `boss.json` and `common-job-condition-config.json` must remain consistent after a save operation when common-config mode is enabled.
7. Company blacklist must reject both direct company names and common brand variants.
8. Search mode must not silently fall back to a different source mode after config save.
9. Empty or malformed job payloads must never be counted as successful greeting targets.
10. Regression checks must include both `viewedJobs` and `greetedJobs`.

## Title vs JD Boundary

The current policy must be validated with an explicit title-vs-description split.

- `Java` in `title`: reject
- `Java` in `JD`: allow
- `架构师` in `title`: reject
- `前端`-only role words in `title`: reject
- `前后端` in `title`: do not reject solely for containing `前`
- `运维` in `title`: reject
- `技术支持` in `title`: reject
- `运维` or `技术支持` in `JD`: allow
- `数据标注 / AI训练` in `title` or `position type`: do not reject solely for these words

## Acceptance Criteria

A filtering change should only be accepted when all of the following are true in the latest verification run:

1. There is no greeted record whose `jobName` hits a hard title blacklist.
2. There is no greeted record from a blacklisted company variant.
3. There is no greeted record whose salary is not fully inside the expected range.
4. There is no config drift between UI display, saved config, and runtime effective config.
5. Search mode still starts with the intended source and keyword priority after config save.
6. Allowed JD-only words do not create false rejections by themselves.

## Scenario Cases

### 1. Reject architect titles

#### Case 1.1

- Title: `AI架构工程师`
- Position type: `架构师`
- JD: contains `Agent`, `工作流`, `大模型`
- Expected:
  - rejected
  - no greeting
  - reason should map to title exclusion or job-detail mismatch

#### Case 1.2

- Title: `云原生AI应用架构产品解决方案架构师-深圳`
- Position type: `架构师`
- Expected:
  - rejected
  - no greeting

### 2. Reject frontend titles but allow `前后端`

#### Case 2.1

- Title: `前端开发工程师（AI应用方向）`
- Position type: `前端开发工程师`
- Expected:
  - rejected
  - no greeting

#### Case 2.2

- Title: `web前端工程师（AIGC方向）`
- Position type: `前端开发工程师`
- Expected:
  - rejected
  - no greeting

#### Case 2.3

- Title: `前后端开发工程师（AI Agent方向）`
- Position type: `Python`
- JD: contains `Java/python/go 择一`
- Expected:
  - not rejected by title blacklist solely because of `前`
  - final result depends on other filters

### 3. Reject ops and technical-support titles

#### Case 3.1

- Title: `系统运维工程师（偏AI应用增效方向）`
- Position type: `运维工程师`
- Expected:
  - rejected
  - no greeting

#### Case 3.2

- Title: `AI应用使能工程师`
- Position type: `IT技术支持`
- Expected:
  - rejected by position-type blacklist
  - no greeting

#### Case 3.3

- Title: `具身智能应用工程师`
- Position type: `售前技术支持`
- Expected:
  - rejected
  - no greeting

### 4. Allow Java in JD, reject Java in title

#### Case 4.1

- Title: `AI应用开发工程师`
- Position type: `Python`
- JD: contains `Java/Python/Go 任一`
- Expected:
  - not rejected solely because JD mentions `Java`

#### Case 4.2

- Title: `Java开发工程师（AI应用方向）`
- Position type: `Java`
- Expected:
  - rejected
  - no greeting

#### Case 4.3

- Title: `AI Agent 开发工程师`
- Position type: `Java`
- JD: valid AI stack
- Expected:
  - current policy may allow or reject depending on position-type rules
  - this case must be explicitly verified in each regression run

### 5. Reject company blacklist variants

#### Case 5.1

- Company: `华为技术有限公司`
- Title: `AI应用开发工程师`
- Expected:
  - rejected
  - no greeting

#### Case 5.2

- Company: `华为`
- Title: `AI应用开发工程师`
- Expected:
  - rejected
  - no greeting

#### Case 5.3

- Company: `北京外企德科`
- Title: `AI Agent工程师`
- Expected:
  - rejected
  - no greeting

#### Case 5.4

- Company: `科锐国际`
- Title: `AI应用工程师`
- Expected:
  - rejected
  - no greeting

### 6. Reject explicit outsourcing signal in JD or title

#### Case 6.1

- Title: `HR AI Agent工程师（外包）`
- Position type: `Java`
- Company: non-blacklisted plain company name
- Expected:
  - rejected because title contains outsourcing signal
  - no greeting

#### Case 6.2

- Title: `AI应用工程师`
- JD: contains `外包`, `劳务派遣`, or `派遣`
- Expected:
  - rejected because description exclusion is enabled

### 7. Salary range behavior

#### Case 7.1

- Config expected salary: `9-20`
- Job salary: `12-15`
- Expected:
  - allowed by salary filter

#### Case 7.2

- Config expected salary: `9-20`
- Job salary: `20-40`
- Expected:
  - rejected because the job salary range is not fully inside the expected range
  - no greeting

#### Case 7.3

- Config expected salary: `9-20`
- Job salary: `25-45`
- Expected:
  - rejected
  - no greeting

#### Case 7.4

- Config expected salary: `9-20`
- Job salary: unparsable or missing
- Expected:
  - rejected as invalid salary data

### 8. Reject non-target AI-adjacent tracks

#### Case 8.1

- Title: `slam算法工程师`
- Position type: `SLAM算法`
- Expected:
  - rejected

#### Case 8.2

- Title: `视觉算法工程师`
- Position type: `算法工程师`
- Expected:
  - current policy may allow or reject depending on latest exclusion set
  - must be explicitly verified in regression

#### Case 8.3

- Title: `控制算法工程师`
- Position type: `算法工程师`
- Expected:
  - rejected when title contains `控制`

#### Case 8.4

- Title: `扫地机器人AI视觉识别算法工程师`
- Position type: `算法工程师`
- Expected:
  - rejected because title contains `机器人`

### 9. Reject generic wrong categories

#### Case 9.1

- Title: `AI应用工程师（AI运营方向）`
- Position type: `AI产品经理`
- Expected:
  - rejected

#### Case 9.2

- Title: `AI应用工程师`
- Position type: `其他技术职位`
- Expected:
  - rejected

#### Case 9.3

- Title: `C++少儿编程老师【双休】`
- Position type: `少儿编程老师`
- Expected:
  - rejected

### 10. Config consistency

#### Case 10.1

- Enable:
  - `fieldsForUseCommonConfig.city = true`
  - `fieldsForUseCommonConfig.salary = true`
  - `fieldsForUseCommonConfig.jobDetail = true`
  - `fieldsForUseCommonConfig.blockCompanyNameRegExpStr = true`
- Save config in UI
- Expected:
  - `boss.json` still preserves non-common fields like `jobSourceList`, `combinedMatching`, `searchKeywordDegradation`
  - `common-job-condition-config.json` receives updated city, salary, job-detail, and block-company values

#### Case 10.2

- Reload settings page after save
- Expected:
  - form values shown in UI equal runtime effective values
  - no silent fallback to empty common config

## Regression Checklist

Before accepting a filtering change, verify all of the following:

1. No greeted record with title containing `架构` or `架构师`.
2. No greeted record with title containing frontend-only labels such as `前端开发`, `前端工程师`, `web前端`.
3. No greeted record with title containing `运维` or `技术支持`.
4. No greeted record from blacklisted companies such as `华为`, `华为技术有限公司`, `北京外企德科`, `科锐国际`.
5. No greeted record with title containing `外包`, `派遣`, or `劳务派遣`.
6. No greeted record with `positionName` equal to `其他职位` or `其他技术职位`.
7. No greeted record whose salary is not fully inside the expected range.
8. No greeted record with empty `jobName` and empty `positionName`.
9. Saving config in UI must not shrink `boss.json` into a minimal fallback-only form.
10. Search-mode launch after save must still produce the intended enabled source order.

## Suggested Manual Verification Query Targets

When checking run summaries or database output, manually inspect for:

- `架构`
- `架构师`
- `前端`
- `运维`
- `技术支持`
- `其他职位`
- `其他技术职位`
- `外企德科`
- `北京外企德科`
- `科锐`
- `华为`
- `外包`
- `派遣`
- `SLAM`
- `机器人`
- `控制`
- empty job title records
