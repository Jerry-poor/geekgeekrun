import { formatResumeJsonToMarkdown } from '../../../common/utils/resume'
import { readConfigFile } from '@geekgeekrun/geek-auto-start-chat-with-boss/runtime-file-utils.mjs'
import {
  buildOpenClawThreadId,
  runOpenClawTurn,
  type OpenClawSessionKey
} from '../openclaw-bridge'
import {
  getOrCreateBossConversationSession,
  markConversationSessionProcessing,
  markConversationSessionActive,
  markConversationSessionBlocked,
  markConversationSessionHandoff,
  saveConversationCheckpoint,
  hasConversationCheckpoint,
  saveConversationTurn,
  ConversationTurnStatus
} from '../conversation-session-store'
import {
  ConversationMessageDirection,
  ConversationTurnAction
} from '@geekgeekrun/sqlite-plugin/dist/enums'

export interface BossConversationMessage {
  mid: string
  text: string
  time?: number | Date | null
  sender: 'boss' | 'self'
}

export interface BossConversationJobContext {
  brandName?: string
  positionName?: string
  encryptJobId: string
  encryptBossId: string
  encryptCurrentUserId: string
  [key: string]: unknown
}

export function buildBossConversationSessionKey(
  jobContext: Pick<
    BossConversationJobContext,
    'encryptBossId' | 'encryptJobId' | 'encryptCurrentUserId'
  >
): OpenClawSessionKey {
  return {
    platform: 'boss',
    encryptBossId: jobContext.encryptBossId,
    encryptJobId: jobContext.encryptJobId,
    encryptCurrentUserId: jobContext.encryptCurrentUserId
  }
}

function normalizeConversationMessageText(message: any) {
  if (typeof message?.text === 'string' && message.text.trim()) {
    return message.text.trim()
  }
  if (message?.messageType === 'image') {
    return '[image]'
  }
  if (message?.messageType === 'dialog') {
    return '[dialog]'
  }
  return `[${message?.messageType || 'unknown'}]`
}

export function mapBossRawMessagesToConversationMessages(rawMessages: any[]): BossConversationMessage[] {
  return rawMessages.map((item) => ({
    mid: String(item.mid),
    text: normalizeConversationMessageText(item),
    time: item.time ?? null,
    sender: item.isSelf ? 'self' : 'boss'
  }))
}

function getCandidateProfile() {
  const resumeObject = (readConfigFile('resumes.json') ?? [])?.[0]
  return {
    markdownResume: formatResumeJsonToMarkdown(resumeObject)
  }
}

export function buildBossConversationTurnPayload({
  jobContext,
  inboundMessages
}: {
  jobContext: BossConversationJobContext
  inboundMessages: BossConversationMessage[]
}) {
  const sessionKey = buildBossConversationSessionKey(jobContext)
  const threadId = buildOpenClawThreadId(sessionKey)
  return {
    sessionKey,
    threadId,
    candidateProfile: getCandidateProfile(),
    jobContext,
    inboundMessages
  }
}

export async function processBossConversationTurn({
  jobContext,
  inboundMessages,
  shouldAutoReply
}: {
  jobContext: BossConversationJobContext
  inboundMessages: BossConversationMessage[]
  shouldAutoReply: boolean
}) {
  const { sessionKey, threadId, candidateProfile } = buildBossConversationTurnPayload({
    jobContext,
    inboundMessages
  })
  const session = await getOrCreateBossConversationSession({
    ...sessionKey,
    openclawThreadId: threadId
  })

  const unsyncedMessages: BossConversationMessage[] = []
  for (const message of inboundMessages) {
    if (await hasConversationCheckpoint(session.id, message.mid)) {
      continue
    }
    unsyncedMessages.push(message)
  }

  if (!unsyncedMessages.length) {
    return {
      session,
      action: ConversationTurnAction.IGNORE,
      shouldSendReply: false
    }
  }

  await markConversationSessionProcessing(session.id)
  for (const message of unsyncedMessages) {
    await saveConversationCheckpoint({
      sessionId: session.id,
      mid: message.mid,
      direction:
        message.sender === 'boss'
          ? ConversationMessageDirection.INBOUND
          : ConversationMessageDirection.OUTBOUND,
      messageTime: message.time ? new Date(message.time) : null
    })
  }

  const latestInboundMessage = unsyncedMessages[unsyncedMessages.length - 1]

  try {
    const turnResult = await runOpenClawTurn({
      sessionKey,
      threadId,
      inboundMessages: unsyncedMessages,
      candidateProfile,
      jobContext
    })

    const mappedStatus =
      turnResult.action === ConversationTurnAction.HANDOFF
        ? ConversationTurnStatus.HANDOFF
        : turnResult.action === ConversationTurnAction.REPLY && shouldAutoReply
          ? ConversationTurnStatus.QUEUED
          : ConversationTurnStatus.SKIPPED

    const turnLog = await saveConversationTurn({
      sessionId: session.id,
      triggerMessageMid: latestInboundMessage.mid,
      openclawRunId: turnResult.openclawRunId,
      decisionAction: turnResult.action,
      replyText: turnResult.reply,
      confidence: turnResult.confidence,
      status: mappedStatus,
      errorMessage: turnResult.reason
    })

    if (turnResult.action === ConversationTurnAction.HANDOFF) {
      await markConversationSessionHandoff(session.id, turnResult.reason)
    } else {
      await markConversationSessionActive(session.id, {
        lastSyncedMid: latestInboundMessage.mid,
        lastInboundAt: latestInboundMessage.time ? new Date(latestInboundMessage.time) : new Date(),
        lastErrorMessage: ''
      })
    }

    return {
      session,
      action: turnResult.action,
      reply: turnResult.reply,
      reason: turnResult.reason,
      confidence: turnResult.confidence,
      openclawRunId: turnResult.openclawRunId,
      turnLogId: turnLog.id,
      shouldSendReply:
        shouldAutoReply &&
        turnResult.action === ConversationTurnAction.REPLY &&
        !!turnResult.reply?.trim()
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    await saveConversationTurn({
      sessionId: session.id,
      triggerMessageMid: latestInboundMessage.mid,
      decisionAction: ConversationTurnAction.WAIT,
      status: ConversationTurnStatus.ERROR,
      errorMessage
    })
    await markConversationSessionBlocked(session.id, errorMessage)
    throw error
  }
}
