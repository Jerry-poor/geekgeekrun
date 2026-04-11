import DingtalkPlugin from '@geekgeekrun/dingtalk-plugin/index.mjs'
import { app, dialog } from 'electron'
import { SyncHook, AsyncSeriesHook } from 'tapable'
import {
  readConfigFile,
  getPublicDbFilePath,
  writeStorageFile
} from '@geekgeekrun/geek-auto-start-chat-with-boss/runtime-file-utils.mjs'
// import { pipeWriteRegardlessError } from '../utils/pipe'
import { sleep } from '@geekgeekrun/utils/sleep.mjs'
import { AUTO_CHAT_ERROR_EXIT_CODE } from '../../../common/enums/auto-start-chat'
import attachListenerForKillSelfOnParentExited from '../../utils/attachListenerForKillSelfOnParentExited'
import minimist from 'minimist'
import SqlitePluginModule from '@geekgeekrun/sqlite-plugin'
import gtag from '../../utils/gtag'
import GtagPlugin from '../../utils/gtag/GtagPlugin'
import { connectToDaemon, sendToDaemon } from '../OPEN_SETTING_WINDOW/connect-to-daemon'
// import { PeriodPushCurrentPageScreenshotPlugin } from '../../utils/screenshot'
import { checkShouldExit } from '../../utils/worker'
import { CookieInvalidHandlePlugin } from '../../features/cookie-invalid-handle-plugin'
import initPublicIpc from '../../utils/initPublicIpc'
import { getLastUsedAndAvailableBrowser } from '../DOWNLOAD_DEPENDENCIES/utils/browser-history'
import { configWithBrowserAssistant } from '../../features/config-with-browser-assistant'
const { default: SqlitePlugin } = SqlitePluginModule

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

function stringifyErrorWithCause(error: unknown): string {
  if (error instanceof Error) {
    const fragments = [error.stack || error.message]
    let currentCause = (error as Error & { cause?: unknown }).cause
    while (currentCause) {
      if (currentCause instanceof Error) {
        fragments.push(`Caused by: ${currentCause.stack || currentCause.message}`)
        currentCause = (currentCause as Error & { cause?: unknown }).cause
      } else {
        fragments.push(`Caused by: ${String(currentCause)}`)
        break
      }
    }
    return fragments.join('\n')
  }

  return String(error)
}

const { groupRobotAccessToken: dingTalkAccessToken } = readConfigFile('dingtalk.json')

const initPlugins = (hooks) => {
  new DingtalkPlugin(dingTalkAccessToken).apply(hooks)
  new SqlitePlugin(getPublicDbFilePath()).apply(hooks)
  new GtagPlugin().apply(hooks)
  // new PeriodPushCurrentPageScreenshotPlugin().apply(hooks)
  new CookieInvalidHandlePlugin().apply(hooks)
}

const runRecordId = minimist(process.argv.slice(2))['run-record-id'] ?? null
const AUTO_CHAT_RUNTIME_STATUS_FILE = 'auto-chat-runtime-status.json'
const recommendPageReadyTimeoutMs = (() => {
  const raw = Number(process.env.AUTO_CHAT_RECOMMEND_PAGE_READY_TIMEOUT_MS)
  if (Number.isFinite(raw) && raw > 0) {
    return raw
  }
  return 5 * 60 * 1000
})()

async function writeAutoChatRuntimeStatus({
  status,
  reason = null
}: {
  status: 'pending' | 'fulfilled' | 'rejected'
  reason?: string | null
}) {
  await writeStorageFile(AUTO_CHAT_RUNTIME_STATUS_FILE, {
    flow: 'auto-chat',
    runRecordId,
    recommendPageReady: {
      status,
      reason
    },
    updatedAt: new Date().toISOString()
  })
}

function exitApp(code = 0) {
  if (app) {
    app.exit(code)
    return
  }
  process.exit(code)
}

function createRecommendPageReadyTimeoutReason() {
  return `RECOMMEND_PAGE_READY_TIMEOUT after ${recommendPageReadyTimeoutMs}ms`
}

const runAutoChat = async () => {
  app?.dock?.hide()
  await writeAutoChatRuntimeStatus({
    status: 'pending'
  })
  let puppeteerExecutable = await getLastUsedAndAvailableBrowser()
  if (!puppeteerExecutable) {
    try {
      await configWithBrowserAssistant({ autoFind: true })
    } catch (error) {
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
    sendToDaemon({
      type: 'worker-to-gui-message',
      data: {
        type: 'prerequisite-step-by-step-checkstep-by-step-check',
        step: {
          id: 'puppeteer-executable-check',
          status: 'rejected'
        },
        runRecordId
      }
    })
    exitApp(AUTO_CHAT_ERROR_EXIT_CODE.PUPPETEER_IS_NOT_EXECUTABLE)
    return
  }
  sendToDaemon({
    type: 'worker-to-gui-message',
    data: {
      type: 'prerequisite-step-by-step-checkstep-by-step-check',
      step: {
        id: 'puppeteer-executable-check',
        status: 'fulfilled'
      },
      runRecordId
    }
  })
  process.env.PUPPETEER_EXECUTABLE_PATH = puppeteerExecutable.executablePath
  const { initPuppeteer, mainLoop, closeBrowserWindow, autoStartChatEventBus } = await import(
    '@geekgeekrun/geek-auto-start-chat-with-boss/index.mjs'
  )
  process.on('disconnect', () => {
    closeBrowserWindow()
    exitApp()
  })
  await initPuppeteer()
  let recommendPageReady = false
  let recommendPageReadyTimedOut = false
  let recommendPageReadyTimeout: NodeJS.Timeout | null = null

  const clearRecommendPageReadyTimeout = () => {
    if (recommendPageReadyTimeout) {
      clearTimeout(recommendPageReadyTimeout)
      recommendPageReadyTimeout = null
    }
  }

  const reportRecommendPageReadyRejected = (reason: string) => {
    if (recommendPageReady) {
      return
    }
    recommendPageReadyTimedOut = true
    clearRecommendPageReadyTimeout()
    void writeAutoChatRuntimeStatus({
      status: 'rejected',
      reason: reason.slice(0, 1000)
    })
    sendToDaemon({
      type: 'worker-to-gui-message',
      data: {
        type: 'prerequisite-step-by-step-checkstep-by-step-check',
        step: {
          id: 'recommend-page-ready',
          status: 'rejected'
        },
        runRecordId
      }
    })
  }

  recommendPageReadyTimeout = setTimeout(() => {
    const reason = createRecommendPageReadyTimeoutReason()
    console.warn(`[AutoChatStartupReadyReporter] ${reason}`)
    reportRecommendPageReadyRejected(reason)
  }, recommendPageReadyTimeoutMs)

  const hooks = {
    puppeteerLaunched: new SyncHook(['browser']),
    pageGotten: new SyncHook(['page']),
    pageLoaded: new SyncHook(),
    cookieWillSet: new AsyncSeriesHook(['cookies']),
    userInfoResponse: new AsyncSeriesHook(['userInfo']),
    mainFlowWillLaunch: new AsyncSeriesHook(['args']),
    jobDetailIsGetFromRecommendList: new AsyncSeriesHook(['userInfo']),
    newChatWillStartup: new AsyncSeriesHook(['positionInfoDetail']),
    newChatStartup: new AsyncSeriesHook(['positionInfoDetail', 'chatRunningContext']),
    jobMarkedAsNotSuit: new AsyncSeriesHook(['positionInfoDetail', 'markDetail']),
    noPositionFoundForCurrentJob: new SyncHook(),
    noPositionFoundAfterTraverseAllJob: new SyncHook(),
    errorEncounter: new SyncHook(['errorInfo']),
    encounterEmptyRecommendJobList: new AsyncSeriesHook(['args']),
    sageTimeEnter: new AsyncSeriesHook(['args']),
    sageTimeExit: new AsyncSeriesHook(['args'])
  }

  hooks.pageLoaded.tap('AutoChatStartupReadyReporter', () => {
    recommendPageReady = true
    clearRecommendPageReadyTimeout()
    void writeAutoChatRuntimeStatus({
      status: 'fulfilled'
    })
    sendToDaemon({
      type: 'worker-to-gui-message',
      data: {
        type: 'prerequisite-step-by-step-checkstep-by-step-check',
        step: {
          id: 'recommend-page-ready',
          status: 'fulfilled'
        },
        runRecordId
      }
    })
  })

  hooks.errorEncounter.tap('AutoChatStartupReadyReporter', (errorInfo) => {
    const text = typeof errorInfo === 'string' ? errorInfo : stringifyErrorWithCause(errorInfo)
    if (
      text.includes('toRecommendPage.documentReady') ||
      text.includes('toRecommendPage.recommendPageReady') ||
      text.includes('Waiting failed: 30000ms exceeded')
    ) {
      reportRecommendPageReadyRejected(text)
    }
  })

  initPlugins(hooks)

  gtag('run_auto_chat_with_boss_main_ready')

  autoStartChatEventBus.once('LOGIN_STATUS_INVALID', () => {
  })

  while (true) {
    try {
      await mainLoop(hooks)
    } catch (err) {
      if (err instanceof Error) {
        if (err.message.includes('LOGIN_STATUS_INVALID')) {
          clearRecommendPageReadyTimeout()
          await writeAutoChatRuntimeStatus({
            status: 'rejected',
            reason: 'LOGIN_STATUS_INVALID'
          })
          await dialog.showMessageBox({
            type: `error`,
            message: `登录状态无效`,
            detail: `请重新登录BOSS直聘`
          })
          process.exit(AUTO_CHAT_ERROR_EXIT_CODE.LOGIN_STATUS_INVALID)
          break
        }
        if (err.message.includes('ERR_INTERNET_DISCONNECTED')) {
          clearRecommendPageReadyTimeout()
          await writeAutoChatRuntimeStatus({
            status: 'rejected',
            reason: 'ERR_INTERNET_DISCONNECTED'
          })
          process.exit(AUTO_CHAT_ERROR_EXIT_CODE.ERR_INTERNET_DISCONNECTED)
          break
        }
        if (err.message.includes('ACCESS_IS_DENIED')) {
          clearRecommendPageReadyTimeout()
          await writeAutoChatRuntimeStatus({
            status: 'rejected',
            reason: 'ACCESS_IS_DENIED'
          })
          process.exit(AUTO_CHAT_ERROR_EXIT_CODE.ACCESS_IS_DENIED)
          break
        }
        if (err.message.includes(`Could not find Chrome`) || err.message.includes(`no executable was found`)) {
          clearRecommendPageReadyTimeout()
          await writeAutoChatRuntimeStatus({
            status: 'rejected',
            reason: 'PUPPETEER_IS_NOT_EXECUTABLE'
          })
          process.exit(AUTO_CHAT_ERROR_EXIT_CODE.PUPPETEER_IS_NOT_EXECUTABLE)
          break
        }
      }
      closeBrowserWindow?.()
      console.error('[Run core main] Unhandled error detail:\n' + stringifyErrorWithCause(err))
      const shouldExit = await checkShouldExit()
      if (shouldExit) {
        clearRecommendPageReadyTimeout()
        await writeAutoChatRuntimeStatus({
          status: 'rejected',
          reason: typeof err === 'string' ? err : stringifyErrorWithCause(err).slice(0, 1000)
        })
        exitApp()
        return
      }
      console.log(
        `[Run core main] An internal error is caught, and browser will be restarted in ${rerunInterval}ms.`
      )
      await sleep(rerunInterval)
    }
  }
}

export const waitForProcessHandShakeAndRunAutoChat = async () => {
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
  await runAutoChat()
}

attachListenerForKillSelfOnParentExited()
