# Boss Channel Bridge

This bridge exposes the Boss web chat as a peer-to-peer channel for OpenClaw main-session routing.

Recommended role split:

- `launcherAgent`: invoked from QQ bot, starts/stops the main process, applies query conditions, and must use `geekgeekrun-flow-runner` for all flow control
- `conversationAgent`: bound to the Boss channel only, handles follow-up recruiter chat

OpenClaw is responsible for:

- maintaining the main session bucket
- deciding reply content
- delegating specialist work to separate agents when needed
- for QQ-triggered start/stop requests, interpreting the flow-runner JSON result instead of driving UI directly

GeekGeekRun is responsible for:

- locating the Boss conversation in the browser
- extracting and persisting chat messages
- translating the live page state into structured conversation input
- typing the reply into the chat box and sending it

## Methods

- `boss.channel.findConversation`
- `boss.channel.pullConversation`
- `boss.channel.sendMessage`

## Usage

Find a conversation:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "F:\Git\geekgeekrun\openclaw_api\boss-channel-bridge\scripts\find-boss-conversation.ps1" -EncryptJobId "xxx" -EncryptBossId "yyy"
```

Pull a conversation and get the OpenClaw-ready input:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "F:\Git\geekgeekrun\openclaw_api\boss-channel-bridge\scripts\pull-boss-conversation.ps1" -EncryptJobId "xxx" -EncryptBossId "yyy"
```

Send a reply into the live Boss chat:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "F:\Git\geekgeekrun\openclaw_api\boss-channel-bridge\scripts\send-boss-message.ps1" -EncryptJobId "xxx" -EncryptBossId "yyy" -Text "您好，我看了岗位介绍，想进一步了解下当前团队最关注的项目经验。"
```

## Notes

- The `bossConversationAgentMain` worker must already be running and connected to the daemon.
- These scripts do not start or stop workers. They only bridge channel-level actions.
- `pullConversation` persists the current chat into the local database before returning the structured payload.
- The recruiter conversation should be routed to the Boss-specific `conversationAgent`, not back into the QQ-triggered `launcherAgent`.
- QQ-triggered stop requests belong to `launcherAgent`, and the agent should surface `runSummary` / `runSummaries` from the flow-runner stop result when available.
