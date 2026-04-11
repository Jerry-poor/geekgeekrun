import { bootstrap, launchBoss } from '../READ_NO_REPLY_AUTO_REMINDER_MAIN/bootstrap'
import { type ChatListItem, MsgStatus } from '../READ_NO_REPLY_AUTO_REMINDER_MAIN/types'
import { Browser, Page } from 'puppeteer'
import { sendMessage } from '../READ_NO_REPLY_AUTO_REMINDER_MAIN/boss-operation'
import { sleep, sleepWithRandomDelay } from '@geekgeekrun/utils/sleep.mjs'
import { app, dialog } from 'electron'
import { initDb } from '@geekgeekrun/sqlite-plugin'
import {
  getPublicDbFilePath,
  readConfigFile,
  readStorageFile,
  writeStorageFile
} from '@geekgeekrun/geek-auto-start-chat-with-boss/runtime-file-utils.mjs'
import { ChatMessageRecord } from '@geekgeekrun/sqlite-plugin/dist/entity/ChatMessageRecord'
import {
  saveChatMessageRecord,
  getJobHireStatusRecord,
  saveJobHireStatusRecord
} from '@geekgeekrun/sqlite-plugin/dist/handlers'
import { BossInfo } from '@geekgeekrun/sqlite-plugin/dist/entity/BossInfo'
import { messageForSaveFilter } from '../../../common/utils/chat-list'
import { AUTO_CHAT_ERROR_EXIT_CODE } from '../../../common/enums/auto-start-chat'
import gtag from '../../utils/gtag'
import { JobHireStatus, ConversationMessageDirection } from '@geekgeekrun/sqlite-plugin/dist/enums'
import dayjs from 'dayjs'
import cheerio from 'cheerio'
import { connectToDaemon, daemonEE, sendToDaemon } from '../OPEN_SETTING_WINDOW/connect-to-daemon'
import { checkShouldExit } from '../../utils/worker'
import minimist from 'minimist'
import { checkCookieListFormat } from '../../../common/utils/cookie'
import { loginWithCookieAssistant } from '../../features/login-with-cookie-assistant'
import initPublicIpc from '../../utils/initPublicIpc'
import { getLastUsedAndAvailableBrowser } from '../DOWNLOAD_DEPENDENCIES/utils/browser-history'
import { configWithBrowserAssistant } from '../../features/config-with-browser-assistant'
import {
  buildBossConversationTurnPayload,
  mapBossRawMessagesToConversationMessages,
  processBossConversationTurn
} from '../../features/boss-conversation-router'
import {
  getOrCreateBossConversationSession,
  markConversationSessionActive,
  saveConversationCheckpoint,
  updateConversationTurn,
  markConversationSessionBlocked
} from '../../features/conversation-session-store'

process.on('SIGTERM', () => {
  console.log('收到SIGTERM信号，正在退出')
  process.exit(0)
})

const rerunInterval = (() => {
  let v = Number(process.env.MAIN_BOSSGEEKGO_RERUN_INTERVAL)
  if (isNaN(v)) {
    v = 3000
  }
  return v
})()

const openclawConfig = readConfigFile('boss.json').autoReminder?.openclaw ?? {}
const autoReplyEnabled = openclawConfig?.enabled && openclawConfig?.autoReply !== false

const dbInitPromise = initDb(getPublicDbFilePath())

export const pageMapByName: {
  boss?: Page | null
} = {}

async function saveCurrentChatRecord(page) {
  const userInfo = await page.evaluate(
    'document.querySelector(".main-wrap").__vue__.$store.state.userInfo'
  )
  const bossInfo = await page.evaluate(
    'document.querySelector(".chat-conversation .chat-record")?.__vue__?.boss'
  )

  if (!userInfo || !bossInfo) {
    return []
  }

  const ds = await dbInitPromise
  const bossInfoRepository = ds.getRepository(BossInfo)
  let targetBossInfo = await bossInfoRepository.findOneBy({
    encryptBossId: bossInfo.encryptBossId
  })
  if (!targetBossInfo) {
    targetBossInfo = new BossInfo()
    Object.assign(targetBossInfo, {
      encryptBossId: bossInfo.encryptBossId,
      name: bossInfo.name,
      title: bossInfo.title,
      date: new Date()
    })
    await bossInfoRepository.save(targetBossInfo)
  }

  const rawChatRecordList =
    (
      await page.evaluate(
        'document.querySelector(".message-content .chat-record").__vue__.records$'
      )
    )?.filter((msg) => ['received', 'sent'].includes(msg.style)) ?? []
  const chatRecordList = rawChatRecordList.map((it) => {
    const mappedItem = {} as InstanceType<typeof ChatMessageRecord>
    mappedItem.mid = it.mid
    mappedItem.encryptFromUserId =
      it.style === 'sent'
        ? userInfo.encryptUserId
        : it.style === 'received'
          ? bossInfo.encryptBossId
          : ''
    mappedItem.encryptToUserId =
      it.style === 'sent'
        ? bossInfo.encryptBossId
        : it.style === 'received'
          ? userInfo.encryptUserId
          : ''
    mappedItem.style = it.style
    mappedItem.type = it.type
    mappedItem.time = it.time ? new Date(it.time) : null
    mappedItem.text = it.text
    if (it.type === 'image') {
      mappedItem.imageUrl = it.image?.originImage?.url
      mappedItem.imageHeight = it.image?.originImage?.url?.height
      mappedItem.imageWidth = it.image?.originImage?.url?.width
    }
    return mappedItem
  })

  await saveChatMessageRecord(ds, chatRecordList)
  return rawChatRecordList
}

async function checkJobIsClosed() {
  const encryptJobId = await pageMapByName.boss!.evaluate(() => {
    return document.querySelector('.chat-conversation .chat-im.chat-editor')?.__vue__?.conversation$
      .encryptJobId
  })
  if (!encryptJobId) {
    return false
  }
  let isJobClosed = false
  let record = await getJobHireStatusRecord(await dbInitPromise, encryptJobId)
  if (
    !record ||
    (record.hireStatus === JobHireStatus.HIRING &&
      Date.now() - Number(dayjs(record.lastSeenDate)) > 6 * 60 * 60 * 1000)
  ) {
    const positionNameElHandle = await pageMapByName.boss!.$(
      `#main .chat-conversation [ka="geek_chat_job_detail"] .right-content`
    )
    if (!positionNameElHandle) {
      return false
    }
    positionNameElHandle.click()
    try {
      const targetPage = await pageMapByName.boss!.browser().waitForTarget((target) => {
        return target.type() === 'page'
      }, { timeout: 15 * 1000 }).then((target) => target.page())
      const targetUrl = targetPage?.url() ?? ''
      if (targetPage && targetUrl.startsWith(`https://www.zhipin.com/job_detail/${encryptJobId}`)) {
        const htmlContent = await targetPage.content()
        if (htmlContent) {
          const $ = cheerio.load(htmlContent)
          const [jobBannerEl] = $('#main .job-banner') ?? []
          if (!jobBannerEl) {
            if (
              htmlContent.includes(`您访问的页面不存在`) ||
              targetUrl === `https://www.zhipin.com/`
            ) {
              await saveJobHireStatusRecord(await dbInitPromise, {
                encryptJobId,
                hireStatus: JobHireStatus.DELETED,
                lastSeenDate: new Date()
              })
            }
          } else {
            const [jobStatusTextEl] = $('#main .job-banner .job-status') ?? []
            if (jobStatusTextEl) {
              const jobStatusText = $(jobStatusTextEl).text()?.trim() ?? ''
              await saveJobHireStatusRecord(await dbInitPromise, {
                encryptJobId,
                hireStatus:
                  jobStatusText === `职位已关闭` ? JobHireStatus.CLOSED : JobHireStatus.HIRING,
                lastSeenDate: new Date()
              })
            }
          }
        }
        await targetPage.close().catch(() => void 0)
      }
    } catch (err) {
      console.log(`checkJobIsClosed error: ${err}`)
    }
    record = await getJobHireStatusRecord(await dbInitPromise, encryptJobId)
  }
  if (record?.hireStatus !== JobHireStatus.HIRING) {
    isJobClosed = true
  }
  return isJobClosed
}

function isSecurityOrDeniedUrl(url: string) {
  return (
    url.startsWith('https://www.zhipin.com/web/common/403.html') ||
    url.startsWith('https://www.zhipin.com/web/common/error.html') ||
    url.startsWith('https://www.zhipin.com/web/user/safe/verify-slider') ||
    url.includes('_security_check=1') ||
    url.includes('security_check=1')
  )
}

let browser: null | Browser = null
let bossConversationRpcRegistered = false

async function trySendReplyAndSync(
  page: Page,
  {
    sessionId,
    turnLogId,
    reply
  }: {
    sessionId: number
    turnLogId?: number
    reply: string
  }
) {
  await sendMessage(page, reply)
  await sleepWithRandomDelay(1800)
  const latestMessageList =
    (
      await page.evaluate(() => {
        return document.querySelector('.message-content .chat-record')?.__vue__?.list$ ?? []
      })
    )?.filter(messageForSaveFilter) ?? []
  const latestSelfMessage = [...latestMessageList].reverse().find((it) => it.isSelf)
  if (latestSelfMessage?.mid) {
    await saveConversationCheckpoint({
      sessionId,
      mid: String(latestSelfMessage.mid),
      direction: ConversationMessageDirection.OUTBOUND,
      messageTime: latestSelfMessage.time ? new Date(latestSelfMessage.time) : new Date()
    })
  }
  await markConversationSessionActive(sessionId, {
    lastOutboundAt: new Date()
  })
  if (turnLogId) {
    await updateConversationTurn(turnLogId, {
      status: 'sent',
      errorMessage: null
    })
  }
}

type BossConversationRpcPayload = {
  encryptJobId?: string
  encryptBossId?: string
  bossName?: string
  brandName?: string
  positionName?: string
  text?: string
}

async function getFriendListData(page: Page) {
  try {
    await page.waitForFunction(
      () => {
        return Array.isArray(document.querySelector('.main-wrap .chat-user')?.__vue__?.list)
      },
      {
        timeout: 5000
      }
    )
  } catch {
    const currentUrl = page.url() ?? ''
    if (isSecurityOrDeniedUrl(currentUrl)) {
      throw new Error('ACCESS_IS_DENIED')
    }
    throw new Error('BOSS_FRIEND_LIST_NOT_READY')
  }
  return (await page.evaluate(
    `document.querySelector('.main-wrap .chat-user')?.__vue__?.list`
  )) as Array<ChatListItem>
}

function normalizeText(value: unknown) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function resolveConversationIndex(
  friendListData: Array<ChatListItem>,
  payload: BossConversationRpcPayload
) {
  const encryptJobId = normalizeText(payload.encryptJobId)
  const encryptBossId = normalizeText(payload.encryptBossId)
  const bossName = normalizeText(payload.bossName)
  const brandName = normalizeText(payload.brandName)
  const positionName = normalizeText(payload.positionName)

  return friendListData.findIndex((item) => {
    if (encryptJobId && normalizeText(item.encryptJobId) !== encryptJobId) {
      return false
    }
    if (encryptBossId && normalizeText(item.encryptBossId) !== encryptBossId) {
      return false
    }
    if (bossName && normalizeText(item.name) !== bossName) {
      return false
    }
    if (brandName && normalizeText(item.brandName) !== brandName) {
      return false
    }
    if (positionName && normalizeText(item.title) !== positionName) {
      return false
    }
    return true
  })
}

async function openConversationByListItem(page: Page, item: ChatListItem, index: number) {
  await page.evaluate((targetIndex) => {
    document
      .querySelector('.chat-content .user-list .user-list-content')
      ?.__vue__.scrollToIndex(targetIndex)
  }, index)
  await sleepWithRandomDelay(1200)
  const clicked = await page.evaluate((target) => {
    const jobLiEls = document.querySelectorAll(
      '.main-wrap .chat-user .user-list-content ul[role=group] li[role=listitem]'
    )
    const el = [...jobLiEls].find((node) => {
      return (
        node?.__vue__?.source?.encryptJobId === target.encryptJobId &&
        node?.__vue__?.source?.encryptBossId === target.encryptBossId
      )
    })
    if (!el) {
      return false
    }
    el.click()
    return true
  }, {
    encryptJobId: item.encryptJobId,
    encryptBossId: item.encryptBossId
  })
  if (!clicked) {
    throw new Error(`CONVERSATION_ITEM_NOT_FOUND:${item.encryptJobId}`)
  }
  try {
    await page.waitForResponse(
      (response) => {
        return response.url().startsWith('https://www.zhipin.com/wapi/zpchat/geek/historyMsg')
      },
      { timeout: 8000 }
    )
  } catch {
    // Allow continuing when the conversation is already active and no history request is emitted.
  }
  await sleepWithRandomDelay(1000)
}

async function getCurrentConversationSnapshot(page: Page) {
  const userInfo = await page.evaluate('document.querySelector(".main-wrap").__vue__.$store.state.userInfo')
  const selectedFriendInfo = await page.evaluate(
    `document.querySelector('.chat-conversation')?.__vue__?.selectedFriend$`
  )
  const conversationInfo = await page.evaluate(
    `document.querySelector('.chat-conversation .chat-im.chat-editor')?.__vue__?.conversation$`
  )
  const historyMessageList =
    (
      await page.evaluate(() => {
        return document.querySelector('.message-content .chat-record')?.__vue__?.list$ ?? []
      })
    )?.filter(messageForSaveFilter) ?? []

  if (!userInfo || !selectedFriendInfo || !conversationInfo) {
    throw new Error('CONVERSATION_CONTEXT_NOT_READY')
  }

  await saveCurrentChatRecord(page)

  const jobContext = {
    brandName: selectedFriendInfo?.brandName,
    positionName: selectedFriendInfo?.positionName,
    encryptJobId: conversationInfo.encryptJobId,
    encryptBossId: selectedFriendInfo.encryptBossId,
    encryptCurrentUserId: userInfo.encryptUserId
  }
  const inboundMessages = mapBossRawMessagesToConversationMessages(historyMessageList)
  const openclawInput = buildBossConversationTurnPayload({
    jobContext,
    inboundMessages
  })
  const session = await getOrCreateBossConversationSession({
    ...openclawInput.sessionKey,
    openclawThreadId: openclawInput.threadId
  })

  return {
    session,
    userInfo,
    selectedFriendInfo,
    conversationInfo,
    historyMessageList,
    inboundMessages,
    jobContext,
    openclawInput
  }
}

async function ensureTargetConversation(
  page: Page,
  payload: BossConversationRpcPayload = {}
) {
  const friendListData = await getFriendListData(page)
  const hasExplicitFilter = Object.values({
    encryptJobId: payload.encryptJobId,
    encryptBossId: payload.encryptBossId,
    bossName: payload.bossName,
    brandName: payload.brandName,
    positionName: payload.positionName
  }).some((value) => Boolean(normalizeText(value)))

  let selectedIndex = -1
  if (hasExplicitFilter) {
    selectedIndex = resolveConversationIndex(friendListData, payload)
    if (selectedIndex < 0) {
      throw new Error('BOSS_CONVERSATION_NOT_FOUND')
    }
    await openConversationByListItem(page, friendListData[selectedIndex], selectedIndex)
  }

  const snapshot = await getCurrentConversationSnapshot(page)
  return {
    ...snapshot,
    selectedListItem: selectedIndex >= 0 ? friendListData[selectedIndex] : null,
    friendListData
  }
}

async function handleBossConversationWorkerRpc(method: string, payload: BossConversationRpcPayload) {
  const page = pageMapByName.boss
  if (!page) {
    throw new Error('BOSS_PAGE_NOT_READY')
  }
  if (isSecurityOrDeniedUrl(page.url() ?? '')) {
    throw new Error('ACCESS_IS_DENIED')
  }

  switch (method) {
    case 'boss.channel.findConversation': {
      const friendListData = await getFriendListData(page)
      const index = resolveConversationIndex(friendListData, payload ?? {})
      if (index < 0) {
        return {
          found: false
        }
      }
      const item = friendListData[index]
      return {
        found: true,
        index,
        conversation: item
      }
    }
    case 'boss.channel.pullConversation': {
      const snapshot = await ensureTargetConversation(page, payload ?? {})
      return {
        found: true,
        session: snapshot.session,
        selectedFriendInfo: snapshot.selectedFriendInfo,
        conversationInfo: snapshot.conversationInfo,
        selectedListItem: snapshot.selectedListItem,
        messages: snapshot.inboundMessages,
        openclawInput: snapshot.openclawInput
      }
    }
    case 'boss.channel.sendMessage': {
      const text = payload?.text?.trim()
      if (!text) {
        throw new Error('MESSAGE_TEXT_REQUIRED')
      }
      const snapshot = await ensureTargetConversation(page, payload ?? {})
      await trySendReplyAndSync(page, {
        sessionId: snapshot.session.id,
        reply: text
      })
      const latestSnapshot = await getCurrentConversationSnapshot(page)
      return {
        success: true,
        session: latestSnapshot.session,
        selectedFriendInfo: latestSnapshot.selectedFriendInfo,
        conversationInfo: latestSnapshot.conversationInfo,
        openclawInput: latestSnapshot.openclawInput
      }
    }
    default: {
      throw new Error(`UNSUPPORTED_WORKER_RPC_METHOD:${method}`)
    }
  }
}

function registerBossConversationWorkerRpc() {
  if (bossConversationRpcRegistered) {
    return
  }
  bossConversationRpcRegistered = true
  daemonEE.on('message', async (message) => {
    if (message?.type !== 'worker-rpc' || message?.workerId !== process.env.GEEKGEEKRUND_WORKER_ID) {
      return
    }
    try {
      const data = await handleBossConversationWorkerRpc(message.method, message.payload ?? {})
      await sendToDaemon(
        {
          type: 'worker-rpc-response',
          workerId: process.env.GEEKGEEKRUND_WORKER_ID,
          rpcRequestId: message.rpcRequestId,
          data
        },
        {
          needCallback: false
        }
      )
    } catch (error) {
      await sendToDaemon(
        {
          type: 'worker-rpc-response',
          workerId: process.env.GEEKGEEKRUND_WORKER_ID,
          rpcRequestId: message.rpcRequestId,
          error: error instanceof Error ? error.message : String(error)
        },
        {
          needCallback: false
        }
      )
    }
  })
}

const mainLoop = async () => {
  if (browser) {
    try {
      const cp = browser.process()
      cp?.kill('SIGKILL')
    } catch {
      //
    } finally {
      browser = null
    }
  }

  let bossCookies = readStorageFile('boss-cookies.json')
  let cookieCheckResult = checkCookieListFormat(bossCookies)
  while (!cookieCheckResult) {
    try {
      await loginWithCookieAssistant()
      bossCookies = readStorageFile('boss-cookies.json')
      cookieCheckResult = checkCookieListFormat(bossCookies)
    } catch {
      throw new Error('LOGIN_STATUS_INVALID')
    }
  }

  browser = await bootstrap()
  const bossPage = await launchBoss(browser)
  await sleep(1000)
  await bossPage?.bringToFront?.().catch(() => void 0)
  await sleep(2000)

  const currentPageUrl = pageMapByName.boss?.url?.() ?? bossPage?.url?.() ?? ''
  if (currentPageUrl.startsWith('https://www.zhipin.com/web/user/')) {
    writeStorageFile('boss-cookies.json', [])
    throw new Error('LOGIN_STATUS_INVALID')
  }
  if (isSecurityOrDeniedUrl(currentPageUrl)) {
    throw new Error('ACCESS_IS_DENIED')
  }

  let cursorToContinueFind = 0

  while (true) {
    if (isSecurityOrDeniedUrl(pageMapByName.boss?.url?.() ?? '')) {
      throw new Error('ACCESS_IS_DENIED')
    }

    await pageMapByName.boss?.waitForFunction(() => {
      return Array.isArray(document.querySelector('.main-wrap .chat-user')?.__vue__?.list)
    })

    const friendListData = (await pageMapByName.boss!.evaluate(
      `document.querySelector('.main-wrap .chat-user')?.__vue__?.list`
    )) as Array<ChatListItem>

    const toCheckItemAtIndex = friendListData.findIndex((it, index) => {
      return (
        index >= cursorToContinueFind &&
        (it.unreadCount > 0 || !it.lastIsSelf || it.lastMsgStatus === MsgStatus.HAS_READ)
      )
    })

    if (toCheckItemAtIndex < 0) {
      const isFinished = await pageMapByName.boss!.evaluate(
        `(document.querySelector('.main-wrap .chat-user .user-list-content div[role=tfoot] .finished')?.textContent ?? '').includes('没有')`
      )
      if (isFinished) {
        cursorToContinueFind = 0
        await pageMapByName.boss?.evaluate(() => {
          document
            .querySelector('.chat-content .user-list .user-list-content')
            ?.__vue__.scrollToIndex(0)
        })
        await sleep(8000)
      } else {
        cursorToContinueFind = friendListData.length - 1
        await pageMapByName.boss?.evaluate(() => {
          document
            .querySelector('.chat-content .user-list .user-list-content')
            ?.__vue__.scrollToBottom()
        })
        await sleep(2500)
      }
      continue
    }

    cursorToContinueFind = toCheckItemAtIndex
    await pageMapByName.boss?.evaluate((index) => {
      document
        .querySelector('.chat-content .user-list .user-list-content')
        ?.__vue__.scrollToIndex(index)
    }, toCheckItemAtIndex)
    await sleep(1500)

    const currentListItem = friendListData[toCheckItemAtIndex]
    const targetElProxy = await (async () => {
      const jsHandle = (
        await pageMapByName.boss?.evaluateHandle((encryptJobId) => {
          const jobLiEls = document.querySelectorAll(
            '.main-wrap .chat-user .user-list-content ul[role=group] li[role=listitem]'
          )
          return [...jobLiEls].find((it) => {
            return it.__vue__.source.encryptJobId === encryptJobId
          })
        }, currentListItem.encryptJobId)
      )?.asElement()
      return jsHandle
    })()

    await targetElProxy?.click()
    await pageMapByName.boss!.waitForResponse((response) => {
      return response.url().startsWith('https://www.zhipin.com/wapi/zpchat/geek/historyMsg')
    })
    await sleepWithRandomDelay(1000)

    const userInfo = await pageMapByName.boss!.evaluate(
      'document.querySelector(".main-wrap").__vue__.$store.state.userInfo'
    )
    const selectedFriendInfo = await pageMapByName.boss?.evaluate(
      `document.querySelector('.chat-conversation')?.__vue__?.selectedFriend$`
    )
    const conversationInfo = await pageMapByName.boss?.evaluate(
      `document.querySelector('.chat-conversation .chat-im.chat-editor')?.__vue__?.conversation$`
    )
    const historyMessageList =
      (
        await pageMapByName.boss?.evaluate(() => {
          return document.querySelector('.message-content .chat-record')?.__vue__?.list$ ?? []
        })
      )?.filter(messageForSaveFilter) ?? []

    await saveCurrentChatRecord(pageMapByName.boss!)

    if (!selectedFriendInfo || !conversationInfo || !userInfo || !historyMessageList?.length) {
      cursorToContinueFind += 1
      await sleep(1000)
      continue
    }

    const latestMessage = historyMessageList[historyMessageList.length - 1]
    if (!latestMessage || latestMessage.isSelf) {
      cursorToContinueFind += 1
      await sleep(1000)
      continue
    }

    const isJobClosed = await checkJobIsClosed()
    if (isJobClosed) {
      cursorToContinueFind += 1
      await sleep(1000)
      continue
    }

    const sessionResult = await processBossConversationTurn({
      jobContext: {
        brandName: selectedFriendInfo?.brandName ?? currentListItem.brandName,
        positionName: selectedFriendInfo?.positionName ?? currentListItem.title,
        encryptJobId: conversationInfo.encryptJobId,
        encryptBossId: selectedFriendInfo.encryptBossId ?? currentListItem.encryptBossId,
        encryptCurrentUserId: userInfo.encryptUserId
      },
      inboundMessages: mapBossRawMessagesToConversationMessages(historyMessageList),
      shouldAutoReply: autoReplyEnabled
    })

    if (!sessionResult.shouldSendReply || !sessionResult.reply?.trim()) {
      cursorToContinueFind += 1
      await sleep(1000)
      continue
    }

    const latestMessageListBeforeSend =
      (
        await pageMapByName.boss?.evaluate(() => {
          return document.querySelector('.message-content .chat-record')?.__vue__?.list$ ?? []
        })
      )?.filter(messageForSaveFilter) ?? []
    const latestBeforeSend = latestMessageListBeforeSend[latestMessageListBeforeSend.length - 1]
    if (!latestBeforeSend || latestBeforeSend.isSelf) {
      if (sessionResult.turnLogId) {
        await updateConversationTurn(sessionResult.turnLogId, {
          status: 'skipped',
          errorMessage: 'latest message is no longer inbound before send'
        })
      }
      cursorToContinueFind += 1
      await sleep(1000)
      continue
    }

    try {
      await trySendReplyAndSync(pageMapByName.boss!, {
        sessionId: sessionResult.session.id,
        turnLogId: sessionResult.turnLogId,
        reply: sessionResult.reply
      })
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      if (sessionResult.turnLogId) {
        await updateConversationTurn(sessionResult.turnLogId, {
          status: 'error',
          errorMessage
        })
      }
      await markConversationSessionBlocked(sessionResult.session.id, errorMessage)
      throw error
    }
    gtag('boss_conversation_agent_reply_sent', {
      sessionId: sessionResult.session.id,
      action: sessionResult.action,
      confidence: sessionResult.confidence
    })
    cursorToContinueFind += 1
    await saveCurrentChatRecord(pageMapByName.boss!)
    await sleep(2000)
  }
}

const runRecordId = minimist(process.argv.slice(2))['run-record-id'] ?? null

export async function runEntry() {
  app?.dock?.hide()
  if (app) {
    await app.whenReady()
    app.on('window-all-closed', (e) => {
      e.preventDefault()
    })
  }
  initPublicIpc()
  await connectToDaemon()
  await sendToDaemon(
    {
      type: 'ping'
    },
    {
      needCallback: true
    }
  )
  registerBossConversationWorkerRpc()
  await sendToDaemon(
    {
      type: 'worker-rpc-register',
      workerId: process.env.GEEKGEEKRUND_WORKER_ID
    },
    {
      needCallback: true
    }
  )
  sendToDaemon({
    type: 'worker-to-gui-message',
    data: {
      type: 'prerequisite-step-by-step-checkstep-by-step-check',
      step: {
        id: 'worker-launch',
        status: 'fulfilled'
      },
      runRecordId
    }
  })
  let puppeteerExecutable = await getLastUsedAndAvailableBrowser()
  if (!puppeteerExecutable) {
    try {
      await configWithBrowserAssistant({ autoFind: true })
    } catch {
      //
    }
    puppeteerExecutable = await getLastUsedAndAvailableBrowser()
  }
  if (!puppeteerExecutable) {
    await dialog.showMessageBox({
      type: `error`,
      message: `未找到可用的浏览器`,
      detail: `请重新运行本程序，按照提示安装、配置浏览器`
    })
    process.exit(AUTO_CHAT_ERROR_EXIT_CODE.PUPPETEER_IS_NOT_EXECUTABLE)
    return
  }
  process.env.PUPPETEER_EXECUTABLE_PATH = puppeteerExecutable.executablePath

  while (true) {
    try {
      await mainLoop()
    } catch (err) {
      console.error(err)
      try {
        await pageMapByName['boss']?.close()
      } catch {
        //
      }
      const shouldExit = await checkShouldExit()
      if (shouldExit) {
        app.exit()
        return
      }
      if (err instanceof Error) {
        if (err.message.includes('LOGIN_STATUS_INVALID')) {
          process.exit(AUTO_CHAT_ERROR_EXIT_CODE.LOGIN_STATUS_INVALID)
          break
        }
        if (err.message.includes('ERR_INTERNET_DISCONNECTED')) {
          process.exit(AUTO_CHAT_ERROR_EXIT_CODE.ERR_INTERNET_DISCONNECTED)
          break
        }
        if (err.message.includes('ACCESS_IS_DENIED')) {
          process.exit(AUTO_CHAT_ERROR_EXIT_CODE.ACCESS_IS_DENIED)
          break
        }
      }
    } finally {
      pageMapByName['boss'] = null
      await sleep(rerunInterval)
    }
  }
  process.exit(0)
}

process.once('uncaughtException', (error) => {
  console.error('uncaughtException', error)
  process.exit(1)
})
process.once('unhandledRejection', (error) => {
  console.log('unhandledRejection', error)
  process.exit(1)
})

process.once('disconnect', () => {
  process.exit(0)
})
