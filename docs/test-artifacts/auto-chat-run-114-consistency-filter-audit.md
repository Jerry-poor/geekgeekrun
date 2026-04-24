# Auto Chat Run 114 Consistency And Filter Audit

## Scope

- Run record: `114`
- Data sources: `[AutoChatMonitor]` structured logs and SQLite run records
- Audit targets:
  - Whether the script-selected job and actual detail job are consistent.
  - Whether greeting decisions follow filter evaluation results.

## Job Consistency

- Detail evaluations checked: `47`
- Selected job/detail job ID mismatches: `0`
- Missing selected/detail job IDs: `0`

Every detail evaluation had matching `selectedJob.encryptJobId` and `detailJob.encryptJobId`. In this run, there is no evidence that the script clicked one job but evaluated or greeted another job.

## Filter Decision Audit

- Detail evaluations: `47`
- Eligible detail evaluations: `16`
- Ineligible detail evaluations: `31`
- Greet candidates selected: `16`
- DB greeted jobs: `16`
- DB marked not suitable jobs: `29`

Decision consistency:

- Eligible but not greeted: `0`
- Ineligible but greeted: `0`
- Greeted without detail evaluation: `0`
- Greet candidate without success record: `0`
- List-stage skipped but later greeted: `0`

In this run, the script did use the filter result to decide greeting:

- All `eligible=true` detail evaluations became greet candidates and had DB greeting records.
- All `eligible=false` detail evaluations were not greeted.
- All list-stage skip decisions remained skipped.

## Ineligible Reason Distribution

- `exclusionKeyword`: `11`
- `combinedScoreBelowThreshold`: `7`
- `active + combinedScoreBelowThreshold`: `4`
- `active`: `3`
- `exclusionKeyword + techStack`: `2`
- `active + exclusionKeyword`: `2`
- `techStack`: `1`
- `companyName`: `1`

## Important Caveat

This audit verifies consistency against the current configured rules. It does not prove the rules match the desired business intent.

Some greeted jobs passed because `combinedMatching.scoreThreshold=1` allows a single title, description, regex, or position-type hit to pass. Examples that may be worth reviewing manually:

- `AI 流程优化工程师`, position type `工业工程师(IE)`, passed by `descriptionHit`.
- `边缘计算AI软件工程师(J10084)`, position type `C/C++`, passed by `descriptionHit`.
- `AI训练工程师（LLM方向）`, position type `数据标注/AI训练师`, passed by `titleHit + descriptionHit`.
- `提示词工程师（AI）`, position type `Python`, passed by `descriptionHit`.
- `资深AI工程师 / 资深数据科学家`, position type `机器学习`, passed by `descriptionHit`.

If these should not be greeted, the issue is filter policy strictness rather than script failing to apply filters. The likely fixes are to add hard excludes for undesired `positionType` values and/or raise the combined score threshold so a description-only hit is insufficient.

## Raw Artifact

Full audit data is stored in `docs/test-artifacts/auto-chat-run-114-consistency-filter-audit.json`.
