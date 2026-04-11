# AGENTS.md

This file is a harness entrypoint, not a documentation file.

## Rule

Main explanation files must live in `docs/`.
Do not expand repository knowledge in `AGENTS.md`.

## AO Workspace

This repo runs in an Agent Orchestrator workspace.
If metadata refresh fails:

```bash
~/.ao/bin/ao-metadata-helper.sh
# then run: update_ao_metadata <key> <value>
```

## Docs Entrypoints

- `docs/ANALYSIS_REPORT_INDEX.md`
- `docs/PROJECT_MEMORY.md`
- `docs/TEST_WORKFLOW.md`
- `docs/TECHNICAL_ANALYSIS_REPORT.md`
- `docs/BOSS_RESUME_UPDATE_PRD.md`
- `docs/OPENCLAW_INTEGRATION.md`

## Routing

- Resume sync: use `docs/BOSS_RESUME_UPDATE_PRD.md`
- OpenClaw conversation takeover: use `docs/OPENCLAW_INTEGRATION.md`
- Filtering, safety, runtime protection: use `docs/TECHNICAL_ANALYSIS_REPORT.md`
- Project memory: use `docs/PROJECT_MEMORY.md`
- Testing workflow: use `docs/TEST_WORKFLOW.md`
- General doc navigation: use `docs/ANALYSIS_REPORT_INDEX.md`

## Constraints

1. Keep `AGENTS.md` short.
2. Put detailed instructions in `docs/`.
3. Prefer updating an existing doc over creating a new root-level markdown file.
4. Update the corresponding doc when behavior changes.
5. Do not overwrite user changes unless asked.
