# Auto Chat Run 114 Monitoring

## Scope

- Flow: `auto-chat`
- Keyword of interest: `AI应用工程师`
- Runtime: repository Electron/daemon flow
- Config: `C:\Users\greed\.geekgeekrun\config\boss.json`

## Summary

- Run record: `114`
- Viewed jobs: `45`
- Greeted jobs: `16`
- Marked not suitable: `29`
- `AI应用工程师` keyword outcome: `seen=10`, `rejected=10`, `greeted=0`, then switched to `AI工程师`

## AI应用工程师 Events

- Monitor events for this keyword: `30`
- List-stage skips: `20`
- Detail evaluations: `10`
- Greet candidates selected: `0`
- Not-greetable button events: `0`

## AI应用工程师 Skip Reasons

- `salary_not_match_no_op`: `12`
- `company_scale_not_match`: `3`
- `combined_exclusion_title`: `3`
- `work_exp_not_match_no_op`: `2`

## AI应用工程师 Detail Rejections

- `exclusionKeyword`: `6`
- `active`: `2`
- `exclusionKeyword + techStack`: `1`
- `techStack`: `1`

## Interpretation

The monitored run did not show a case where the script reached a valid `立即沟通` button for `AI应用工程师` and then skipped it. For this keyword, all candidates were rejected before greeting eligibility:

- Some were filtered at list stage by salary, company scale, title exclusion, or work experience.
- Some entered detail and were rejected by description/title/position exclusions such as `售前技术支持`, `产品经理`, `RPA`, `实施`, or by missing tech stack.
- Two otherwise matching jobs were rejected because the boss active status was `本月活跃`, which is inside the configured inactive range.

After 10 rejected jobs and 0 greetings, `searchKeywordDegradation` degraded `AI应用工程师` and moved to the next keyword.

## Raw Artifact

Structured event details are stored in `docs/test-artifacts/auto-chat-run-114-monitoring.json`.
