import { getPublicDbFilePath } from '@geekgeekrun/geek-auto-start-chat-with-boss/runtime-file-utils.mjs'
import { initDb } from '@geekgeekrun/sqlite-plugin'
import {
  getOrCreateConversationSession,
  updateConversationSession,
  hasConversationMessageCheckpoint,
  saveConversationMessageCheckpoint,
  saveConversationTurnLog,
  getConversationSessionByKey,
  updateConversationTurnLog
} from '@geekgeekrun/sqlite-plugin/dist/handlers'
import {
  ConversationSessionStatus,
  ConversationTurnStatus
} from '@geekgeekrun/sqlite-plugin/dist/enums'

const dbInitPromise = initDb(getPublicDbFilePath())

export async function findConversationSessionByKey(key) {
  const ds = await dbInitPromise
  return await getConversationSessionByKey(ds, key)
}

export async function getOrCreateBossConversationSession(sessionInfo) {
  const ds = await dbInitPromise
  return await getOrCreateConversationSession(ds, sessionInfo, {
    status: ConversationSessionStatus.ACTIVE
  })
}

export async function markConversationSessionProcessing(sessionId: number) {
  const ds = await dbInitPromise
  return await updateConversationSession(ds, sessionId, {
    status: ConversationSessionStatus.PROCESSING
  })
}

export async function markConversationSessionActive(
  sessionId: number,
  patch: {
    lastSyncedMid?: string
    lastInboundAt?: Date
    lastOutboundAt?: Date
    lastErrorMessage?: string
  } = {}
) {
  const ds = await dbInitPromise
  return await updateConversationSession(ds, sessionId, {
    status: ConversationSessionStatus.ACTIVE,
    ...patch
  })
}

export async function markConversationSessionBlocked(sessionId: number, lastErrorMessage?: string) {
  const ds = await dbInitPromise
  return await updateConversationSession(ds, sessionId, {
    status: ConversationSessionStatus.BLOCKED,
    lastErrorMessage
  })
}

export async function markConversationSessionHandoff(sessionId: number, lastErrorMessage?: string) {
  const ds = await dbInitPromise
  return await updateConversationSession(ds, sessionId, {
    status: ConversationSessionStatus.HANDOFF,
    lastErrorMessage
  })
}

export async function markConversationSessionClosed(sessionId: number, lastErrorMessage?: string) {
  const ds = await dbInitPromise
  return await updateConversationSession(ds, sessionId, {
    status: ConversationSessionStatus.CLOSED,
    lastErrorMessage
  })
}

export async function hasConversationCheckpoint(sessionId: number, mid: string) {
  const ds = await dbInitPromise
  return await hasConversationMessageCheckpoint(ds, sessionId, mid)
}

export async function saveConversationCheckpoint(payload) {
  const ds = await dbInitPromise
  return await saveConversationMessageCheckpoint(ds, payload)
}

export async function saveConversationTurn(payload) {
  const ds = await dbInitPromise
  return await saveConversationTurnLog(ds, payload)
}

export async function updateConversationTurn(turnLogId: number, patch) {
  const ds = await dbInitPromise
  return await updateConversationTurnLog(ds, turnLogId, patch)
}

export { dbInitPromise, ConversationSessionStatus, ConversationTurnStatus }
