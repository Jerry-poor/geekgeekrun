# OpenClaw API

This directory contains the OpenClaw-facing flow skill and the contract for calling it.

## Structure

- `geekgeekrun-flow-runner/`
  - repo-local skill for starting, stopping, and checking managed GeekGeekRun flows
  - includes the stable `auto-chat` default profile scheme
- `boss-channel-bridge/`
  - channel-level bridge for Boss peer-to-peer conversations
  - exposes conversation lookup, pull, and send operations for OpenClaw main-session routing

## How OpenClaw Dialog Should Work

OpenClaw should not drive the browser directly for this workflow. The dialog layer should translate user intent into script calls and then summarize the JSON result.

Recommended interaction loop:

1. Parse the user intent
2. Map the intent to one of:
   - `status-flow.ps1`
   - `start-auto-chat.ps1`
   - `start-rechat.ps1`
   - `start-resume-sync.ps1`
   - `stop-flow.ps1`
   - `stop-all.ps1`
3. Execute the script
4. Read the JSON result
5. Respond with:
   - target flow
   - `running` or `success`
   - worker mode
   - PID when present
   - `userDataDir` and `sessionInjectionMode` when relevant

## Default Auto-Chat Scheme

OpenClaw can start auto-chat without additional parameters:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "F:\Git\geekgeekrun\openclaw_api\geekgeekrun-flow-runner\scripts\start-auto-chat.ps1"
```

That script reads:

- `F:\Git\geekgeekrun\openclaw_api\geekgeekrun-flow-runner\defaults\auto-chat.json`

Current default policy:

- fixed `userDataDir`
- `sessionInjectionMode = none`

## Example Intent Mapping

- "启动打招呼"
  - call `start-auto-chat.ps1`
- "看下打招呼有没有在跑"
  - call `status-flow.ps1 -Flow auto-chat`
- "停止当前守护进程"
  - call `stop-all.ps1`
- "切到已读不回"
  - call `stop-all.ps1`, then `start-rechat.ps1`

## Notes

- Reuse the same fixed `userDataDir` for stable login-state reuse.
- Do not reintroduce cookie/localStorage injection as the default path.
- If auto-chat hits an unrecoverable security page, recovery should happen inside the same fixed browser profile.

## Boss Channel Bridge

When OpenClaw is used as the main conversation bucket, it should call the Boss channel bridge instead of flow-runner scripts for turn-level messaging.

Bridge responsibilities:

1. Find the live Boss conversation in the browser
2. Extract current chat messages from the page and persist them locally
3. Return a structured `openclawInput` payload keyed by:
   - `platform`
   - `encryptBossId`
   - `encryptJobId`
   - `encryptCurrentUserId`
4. Type OpenClaw's final reply into the chat input and send it

OpenClaw should not use these scripts to start or stop workers. The conversation worker must already be running.

Recommended OpenClaw split:

- QQ bot -> `launcherAgent`
  - starts the main process
  - applies filter conditions
  - must use `openclaw_api/geekgeekrun-flow-runner` as the flow-control skill
  - for `stop-flow.ps1` and `stop-all.ps1`, must read `runSummary` or `runSummaries`
  - when stop summary is present, should return:
    - viewed job total
    - greeted job total
    - recent job samples when useful
- Boss channel -> `conversationAgent`
  - consumes Boss messages only
  - uses the Boss channel bridge
  - must not own startup, resume-sync, or config-edit capabilities
