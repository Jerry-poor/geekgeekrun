import { app, dialog } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import minimist from 'minimist'
import type { Browser, Page } from 'puppeteer'
import { sleep } from '@geekgeekrun/utils/sleep.mjs'
import { initPuppeteer } from '@geekgeekrun/geek-auto-start-chat-with-boss/index.mjs'
import {
  readStorageFile,
  writeStorageFile
} from '@geekgeekrun/geek-auto-start-chat-with-boss/runtime-file-utils.mjs'
import { setDomainLocalStorage } from '@geekgeekrun/utils/puppeteer/local-storage.mjs'
import { checkCookieListFormat } from '../../../common/utils/cookie'
import { AUTO_CHAT_ERROR_EXIT_CODE } from '../../../common/enums/auto-start-chat'
import { loginWithCookieAssistant } from '../../features/login-with-cookie-assistant'
import { getLastUsedAndAvailableBrowser } from '../DOWNLOAD_DEPENDENCIES/utils/browser-history'
import { configWithBrowserAssistant } from '../../features/config-with-browser-assistant'
import attachListenerForKillSelfOnParentExited from '../../utils/attachListenerForKillSelfOnParentExited'
import { checkShouldExit } from '../../utils/worker'

const runRecordId = minimist(process.argv.slice(2))['run-record-id'] ?? null
const attachmentFilePath = minimist(process.argv.slice(2))['attachment-file-path'] ?? ''

const localStoragePageUrl = 'https://www.zhipin.com/desktop/'
const bossLoginPageUrl = 'https://www.zhipin.com/web/user/?intent=0'
const bossJobPageUrl = 'https://www.zhipin.com/web/geek/job'
const resumePageUrl = 'https://cv.zhipin.com/my-resumes/'

function isLoginOrExpiredPage(pageUrl: string, bodyText: string) {
  return (
    /\/web\/user\//.test(pageUrl) ||
    /\/web\/passport\//.test(pageUrl) ||
    /登录\/注册/.test(bodyText) ||
    /请登录|登录后查看|登录失效|请先登录/.test(bodyText)
  )
}

async function waitForPageReady(page: Page) {
  await page
    .waitForFunction(() => document.readyState === 'complete', { timeout: 30 * 1000 })
    .catch(() => void 0)
}

async function ensurePageNameHelper(page: Page) {
  await page
    .evaluate(() => {
      const globalAny = globalThis as typeof globalThis & { __name?: (fn: unknown) => unknown }
      if (typeof globalAny.__name !== 'function') {
        globalAny.__name = (fn) => fn
      }
    })
    .catch(() => void 0)
}

async function ensureBrowserExecutable() {
  let puppeteerExecutable = await getLastUsedAndAvailableBrowser()
  if (!puppeteerExecutable) {
    try {
      await configWithBrowserAssistant({ autoFind: true, windowOption: {} })
    } catch {
      //
    }
    puppeteerExecutable = await getLastUsedAndAvailableBrowser()
  }
  if (!puppeteerExecutable) {
    await dialog.showMessageBox({
      type: 'error',
      message: '未找到可用的浏览器',
      detail: '请重新运行本程序，按照提示安装、配置浏览器'
    })
    throw new Error('PUPPETEER_IS_NOT_EXECUTABLE')
  }
  process.env.PUPPETEER_EXECUTABLE_PATH = puppeteerExecutable.executablePath
}

async function restoreBossSession(browser: Browser, page: Page) {
  const bossCookies = readStorageFile('boss-cookies.json')
  const bossLocalStorage = readStorageFile('boss-local-storage.json')

  if (!checkCookieListFormat(bossCookies)) {
    await loginWithCookieAssistant()
  }

  const updatedCookies = readStorageFile('boss-cookies.json')
  if (checkCookieListFormat(updatedCookies)) {
    await page.setCookie(...updatedCookies)
  }
  await setDomainLocalStorage(browser, localStoragePageUrl, bossLocalStorage)
}

async function gotoBossLoginPage(page: Page) {
  await page.goto(bossLoginPageUrl, { waitUntil: 'domcontentloaded', timeout: 0 })
  await waitForPageReady(page)
  while (/security_check=1|zp\/security\.html/.test(page.url())) {
    await sleep(3000)
    await waitForPageReady(page)
  }
}

async function gotoResumePage(page: Page) {
  await page.goto(resumePageUrl, { waitUntil: 'domcontentloaded', timeout: 0 })
  await waitForPageReady(page)
  while (/security_check=1|zp\/security\.html/.test(page.url())) {
    await sleep(3000)
    await waitForPageReady(page)
  }
}

async function gotoBossJobPage(page: Page) {
  await page.goto(bossJobPageUrl, { waitUntil: 'domcontentloaded', timeout: 0 })
  await waitForPageReady(page)
  while (/security_check=1|zp\/security\.html/.test(page.url())) {
    await sleep(3000)
    await waitForPageReady(page)
  }
}

async function waitForManualLogin(page: Page) {
  const start = Date.now()
  while (Date.now() - start < 20 * 60 * 1000) {
    const bodyText = await page.evaluate(() => document.body?.innerText ?? '')
    if (!isLoginOrExpiredPage(page.url(), bodyText)) {
      return true
    }
    await sleep(3000)
  }
  return false
}

async function ensureLoggedIn(browser: Browser, page: Page) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await restoreBossSession(browser, page)
    await gotoResumePage(page)
    let bodyText = await page.evaluate(() => document.body?.innerText ?? '')
    if (!isLoginOrExpiredPage(page.url(), bodyText)) {
      return
    }
    await gotoBossLoginPage(page)
    try {
      await loginWithCookieAssistant()
    } catch (error) {
      console.warn('[boss-resume-sync] login assistant unavailable, wait for manual login')
      const manualLoginOk = await waitForManualLogin(page)
      if (!manualLoginOk) {
        throw error
      }
    }
    await gotoResumePage(page)
    bodyText = await page.evaluate(() => document.body?.innerText ?? '')
    if (!isLoginOrExpiredPage(page.url(), bodyText)) {
      return
    }
  }
  throw new Error('LOGIN_STATUS_INVALID')
}

async function hasAttachmentManagementCard(page: Page) {
  return await page.evaluate(() => {
    const normalizeText = (value: string | null | undefined) =>
      (value ?? '').replace(/\s+/g, ' ').trim()
    const isVisibleElement = (el: Element | null) => {
      if (!el) {
        return false
      }
      const style = window.getComputedStyle(el as HTMLElement)
      const rect = (el as HTMLElement).getBoundingClientRect()
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0
      )
    }

    return [...document.querySelectorAll('body *')].some((el) => {
      if (!isVisibleElement(el)) {
        return false
      }
      return normalizeText(el.textContent).includes('附件管理')
    })
  })
}

async function ensureResumePageByTopNav(page: Page) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await gotoBossJobPage(page)
    const clicked = await page.evaluate(() => {
      const normalizeText = (value: string | null | undefined) =>
        (value ?? '').replace(/\s+/g, ' ').trim()
      const isVisibleElement = (el: Element | null) => {
        if (!el) {
          return false
        }
        const style = window.getComputedStyle(el as HTMLElement)
        const rect = (el as HTMLElement).getBoundingClientRect()
        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          rect.width > 0 &&
          rect.height > 0
        )
      }
      const clickableSelector = 'a,button,div,span'
      const candidates = [...document.querySelectorAll(clickableSelector)].filter((el) => {
        if (!isVisibleElement(el)) {
          return false
        }
        if (normalizeText(el.textContent) !== '简历') {
          return false
        }
        const rect = (el as HTMLElement).getBoundingClientRect()
        if (rect.top > window.innerHeight * 0.35 || rect.left < window.innerWidth * 0.55) {
          return false
        }

        const parentText = normalizeText((el.parentElement as HTMLElement | null)?.innerText)
        return parentText.includes('消息')
      }) as HTMLElement[]

      const target = candidates.sort((a, b) => {
        const rectA = a.getBoundingClientRect()
        const rectB = b.getBoundingClientRect()
        return rectB.left - rectA.left
      })[0]
      if (!target) {
        return false
      }
      target.click()
      return true
    })

    if (clicked) {
      await sleep(1800)
      await waitForPageReady(page)
      const currentUrl = page.url()
      if (/resume|my-resumes/.test(currentUrl) || (await hasAttachmentManagementCard(page))) {
        return
      }
    }
  }

  await gotoResumePage(page)
  if (!(await hasAttachmentManagementCard(page))) {
    throw new Error('CANNOT_ENTER_RESUME_PAGE')
  }
}

async function clickAttachmentRowMenu(page: Page, targetFileName: string) {
  return await page.evaluate((preferredFileName) => {
    const normalizeText = (value: string | null | undefined) =>
      (value ?? '').replace(/\s+/g, ' ').trim()
    const isVisibleElement = (el: Element | null) => {
      if (!el) {
        return false
      }
      const style = window.getComputedStyle(el as HTMLElement)
      const rect = (el as HTMLElement).getBoundingClientRect()
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0
      )
    }
    const clickableSelector = 'button,a,div,span,i'
    const allElements = [...document.querySelectorAll('body *')]
    const titleNode = allElements.find((el) => {
      return isVisibleElement(el) && normalizeText(el.textContent) === '附件管理'
    })
    if (!titleNode) {
      return { ok: false, reason: 'ATTACHMENT_CARD_TITLE_NOT_FOUND' }
    }

    const card = [titleNode, ...allElements]
      .map((el) => el.closest('section,aside,article,div'))
      .find((el) => {
        if (!el || !isVisibleElement(el)) {
          return false
        }
        const text = normalizeText((el as HTMLElement).innerText)
        if (!text.includes('附件管理')) {
          return false
        }
        if (!/文件（?\d+\/3）?/.test(text) && !text.includes('文件')) {
          return false
        }
        const rect = (el as HTMLElement).getBoundingClientRect()
        return rect.left > window.innerWidth * 0.45
      }) as HTMLElement | undefined

    if (!card) {
      return { ok: false, reason: 'ATTACHMENT_CARD_NOT_FOUND' }
    }

    const rowCandidates = [...card.querySelectorAll('div,li,section,article')].filter((el) => {
      if (!isVisibleElement(el)) {
        return false
      }
      const text = normalizeText((el as HTMLElement).innerText)
      if (!text || !/\.(pdf|doc|docx)\b/i.test(text)) {
        return false
      }
      return [...el.querySelectorAll(clickableSelector)].some((node) => {
        if (!isVisibleElement(node)) {
          return false
        }
        const nodeRect = (node as HTMLElement).getBoundingClientRect()
        const rowRect = (el as HTMLElement).getBoundingClientRect()
        const nodeText = normalizeText(node.textContent)
        return (
          nodeRect.left >= rowRect.left + rowRect.width * 0.7 &&
          nodeRect.top >= rowRect.top - 8 &&
          nodeRect.bottom <= rowRect.bottom + 8 &&
          (nodeText === '...' ||
            nodeText === '···' ||
            nodeText === '⋮' ||
            nodeText === '' ||
            /更多/.test(nodeText))
        )
      })
    }) as HTMLElement[]

    if (!rowCandidates.length) {
      return { ok: false, reason: 'ATTACHMENT_ROW_NOT_FOUND' }
    }

    const preferredNames = [preferredFileName, 'resume.pdf'].filter(Boolean)
    const scoredRows = rowCandidates.map((row, index) => {
      const text = normalizeText(row.innerText)
      let score = 0
      preferredNames.forEach((name, nameIndex) => {
        if (!name) {
          return
        }
        if (text.includes(name)) {
          score += 200 - nameIndex * 20
        }
      })
      if (/\.(pdf|doc|docx)\b/i.test(text)) {
        score += 40
      }
      score += Math.max(0, 20 - index)
      return { row, score, text }
    })
    const targetRow = scoredRows.sort((a, b) => b.score - a.score)[0]?.row
    if (!targetRow) {
      return { ok: false, reason: 'ATTACHMENT_ROW_PICK_FAILED' }
    }

    const menuTarget = [...targetRow.querySelectorAll(clickableSelector)]
      .filter((node) => isVisibleElement(node))
      .sort((a, b) => {
        const rectA = (a as HTMLElement).getBoundingClientRect()
        const rectB = (b as HTMLElement).getBoundingClientRect()
        return rectB.left - rectA.left
      })
      .find((node) => {
        const nodeText = normalizeText(node.textContent)
        const nodeRect = (node as HTMLElement).getBoundingClientRect()
        const rowRect = targetRow.getBoundingClientRect()
        return (
          nodeRect.left >= rowRect.left + rowRect.width * 0.7 &&
          (nodeText === '...' ||
            nodeText === '···' ||
            nodeText === '⋮' ||
            nodeText === '' ||
            /更多/.test(nodeText))
        )
      }) as HTMLElement | undefined

    if (!menuTarget) {
      return { ok: false, reason: 'ROW_MENU_BUTTON_NOT_FOUND' }
    }

    menuTarget.click()
    return {
      ok: true,
      fileText: normalizeText(targetRow.innerText)
    }
  }, targetFileName)
}

async function clickDeleteInRowContextMenu(page: Page) {
  return await page.evaluate(() => {
    const normalizeText = (value: string | null | undefined) =>
      (value ?? '').replace(/\s+/g, ' ').trim()
    const isVisibleElement = (el: Element | null) => {
      if (!el) {
        return false
      }
      const style = window.getComputedStyle(el as HTMLElement)
      const rect = (el as HTMLElement).getBoundingClientRect()
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0
      )
    }

    const clickableSelector = 'button,a,div,span,li'
    const deleteTarget = [...document.querySelectorAll(clickableSelector)].find((el) => {
      if (!isVisibleElement(el)) {
        return false
      }
      if (normalizeText(el.textContent) !== '删除') {
        return false
      }
      const text = normalizeText((el.parentElement as HTMLElement | null)?.innerText)
      if (text.includes('确认删除这份简历吗')) {
        return false
      }
      const rect = (el as HTMLElement).getBoundingClientRect()
      return rect.width < window.innerWidth * 0.4
    }) as HTMLElement | undefined

    if (!deleteTarget) {
      return false
    }
    deleteTarget.click()
    return true
  })
}

async function confirmDeleteIfNeeded(page: Page) {
  return await page.evaluate(() => {
    const normalizeText = (value: string | null | undefined) =>
      (value ?? '').replace(/\s+/g, ' ').trim()
    const isVisibleElement = (el: Element | null) => {
      if (!el) {
        return false
      }
      const style = window.getComputedStyle(el as HTMLElement)
      const rect = (el as HTMLElement).getBoundingClientRect()
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0
      )
    }

    const confirmModal = [...document.querySelectorAll('body *')].find((el) => {
      const text = normalizeText(el.textContent)
      return text.includes('确认删除这份简历吗') && isVisibleElement(el)
    })
    if (!confirmModal) {
      return false
    }

    const confirmButton = [...confirmModal.querySelectorAll('button,div,a,span')].find((el) => {
      return normalizeText(el.textContent) === '删除' && isVisibleElement(el)
    }) as HTMLElement | undefined
    if (!confirmButton) {
      return false
    }
    confirmButton.click()
    return true
  })
}

async function deleteExistingResume(page: Page, targetFileName: string) {
  for (let i = 0; i < 3; i++) {
    const menuResult = await clickAttachmentRowMenu(page, targetFileName)
    if (!menuResult?.ok) {
      return
    }

    await sleep(800)
    const clickedDelete = await clickDeleteInRowContextMenu(page)
    if (!clickedDelete) {
      throw new Error('ATTACHMENT_DELETE_ACTION_NOT_FOUND')
    }

    await sleep(800)
    await confirmDeleteIfNeeded(page)
    await sleep(1500)
    await waitForPageReady(page)

    const cardText = await page.evaluate(() => document.body?.innerText ?? '')
    const basenamePattern = targetFileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const targetStillExists = targetFileName ? new RegExp(basenamePattern).test(cardText) : false
    if (
      !targetStillExists ||
      cardText.includes('点击上传简历') ||
      cardText.includes('文件（0/3）')
    ) {
      return
    }
  }
}

async function clickAttachmentUploadEntry(page: Page) {
  const clicked = await page.evaluate(() => {
    const normalizeText = (value: string | null | undefined) =>
      (value ?? '').replace(/\s+/g, ' ').trim()
    const isVisibleElement = (el: Element | null) => {
      if (!el) {
        return false
      }
      const style = window.getComputedStyle(el as HTMLElement)
      const rect = (el as HTMLElement).getBoundingClientRect()
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0
      )
    }
    const allElements = [...document.querySelectorAll('body *')]
    const cardTitle = allElements.find((el) => {
      return isVisibleElement(el) && normalizeText(el.textContent) === '附件管理'
    })
    if (!cardTitle) {
      return false
    }

    const card = [cardTitle, ...allElements]
      .map((el) => el.closest('section,aside,article,div'))
      .find((el) => {
        if (!el || !isVisibleElement(el)) {
          return false
        }
        const text = normalizeText((el as HTMLElement).innerText)
        if (!text.includes('附件管理')) {
          return false
        }
        const rect = (el as HTMLElement).getBoundingClientRect()
        return rect.left > window.innerWidth * 0.45
      }) as HTMLElement | undefined

    if (!card) {
      return false
    }

    const cardRect = card.getBoundingClientRect()
    const uploadEntry = [...card.querySelectorAll('button,a,div,span,i')].find((el) => {
      if (!isVisibleElement(el)) {
        return false
      }
      const text = normalizeText(el.textContent)
      const rect = (el as HTMLElement).getBoundingClientRect()
      if (rect.top > cardRect.top + Math.min(cardRect.height * 0.35, 120)) {
        return false
      }
      if (rect.left < cardRect.left + cardRect.width * 0.65) {
        return false
      }
      if (['导入已有简历', '导出为附件简历', '预览'].includes(text)) {
        return false
      }
      return text === '+' || text === '＋'
    }) as HTMLElement | undefined

    if (!uploadEntry) {
      return false
    }
    uploadEntry.click()
    return true
  })

  if (!clicked) {
    throw new Error('ATTACHMENT_UPLOAD_ENTRY_NOT_FOUND')
  }
}

async function findResumeUploadInput(page: Page) {
  const selectors = [
    'input.input-file[type="file"]',
    'input[type="file"]',
    'input[accept*="pdf"]',
    'input[accept*="msword"]'
  ]

  const frames = [page.mainFrame(), ...page.frames()]
  for (const frame of frames) {
    for (const selector of selectors) {
      const handle = await frame.$<HTMLInputElement>(selector)
      if (handle) {
        return handle
      }
    }
  }
  return null
}

async function uploadResume(page: Page, filePath: string) {
  let inputHandle = await findResumeUploadInput(page)
  if (!inputHandle) {
    await clickAttachmentUploadEntry(page)
    await sleep(1200)
    inputHandle = await findResumeUploadInput(page)
  }
  if (!inputHandle) {
    const bodyText = await page.evaluate(() => document.body?.innerText ?? '')
    throw new Error(`CANNOT_FIND_RESUME_UPLOAD_INPUT:${bodyText.slice(0, 300)}`)
  }

  const postResponsePromise = page
    .waitForResponse(
      (response) =>
        response.url().includes('zpcvresume') &&
        response.request().method() !== 'GET' &&
        response.status() < 500,
      {
        timeout: 120 * 1000
      }
    )
    .catch(() => null)

  await inputHandle.uploadFile(filePath)
  await sleep(1500)

  await page.evaluate(() => {
    const isVisibleElement = (el: Element) => {
      const style = window.getComputedStyle(el as HTMLElement)
      const rect = (el as HTMLElement).getBoundingClientRect()
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0
      )
    }

    const clickTargets = [...document.querySelectorAll('button,div,a,span')].filter((el) => {
      const text = (el.textContent ?? '').trim()
      return ['上传', '确定', '保存', '完成'].includes(text) && isVisibleElement(el)
    }) as HTMLElement[]
    clickTargets[0]?.click()
  })

  const response = await postResponsePromise
  if (!response) {
    await page
      .waitForFunction(
        () => {
          const bodyText = document.body?.innerText ?? ''
          return !bodyText.includes('上传进度') && !bodyText.includes('点击上传简历')
        },
        { timeout: 120 * 1000 }
      )
      .catch(() => void 0)
  }

  await sleep(1500)
  const bodyText = await page.evaluate(() => document.body?.innerText ?? '')
  if (bodyText.includes('点击上传简历')) {
    throw new Error('RESUME_UPLOAD_NOT_FINISHED')
  }
}

async function persistSession(page) {
  try {
    const cookies = await page.cookies()
    await writeStorageFile('boss-cookies.json', cookies)
  } catch {
    //
  }

  try {
    const localStorageSnapshot = await page.evaluate(() => {
      return Object.fromEntries(Object.entries(localStorage))
    })
    await writeStorageFile('boss-local-storage.json', localStorageSnapshot)
  } catch {
    //
  }
}

async function run() {
  app?.dock?.hide()
  console.log('[boss-resume-sync] runRecordId:', runRecordId)
  if (!attachmentFilePath?.trim()) {
    await dialog.showMessageBox({
      type: 'error',
      message: '未提供简历文件',
      detail: '请在界面中先选择一个 PDF / DOC / DOCX 文件'
    })
    throw new Error('MISSING_ATTACHMENT_FILE')
  }
  if (!fs.existsSync(attachmentFilePath)) {
    await dialog.showMessageBox({
      type: 'error',
      message: '简历文件不存在',
      detail: attachmentFilePath
    })
    throw new Error('ATTACHMENT_FILE_NOT_FOUND')
  }

  await ensureBrowserExecutable()

  const { puppeteer } = await initPuppeteer()
  const browser = await puppeteer.launch({
    headless: false,
    pipe: true
  })
  const [page] = await browser.pages()
  if (!page) {
    throw new Error('NO_BROWSER_PAGE')
  }

  process.on('disconnect', () => {
    try {
      browser.process()?.kill()
    } catch {
      //
    }
    app.exit()
  })

  await ensureLoggedIn(browser, page)
  await ensurePageNameHelper(page)
  await ensureResumePageByTopNav(page)

  const targetFileName = path.basename(attachmentFilePath)
  await deleteExistingResume(page, targetFileName)
  if (await checkShouldExit()) {
    browser.process()?.kill()
    return
  }
  await uploadResume(page, attachmentFilePath)
  await persistSession(page)

  await sleep(1000)
  browser.process()?.kill()
}

run().catch(async (error) => {
  console.error(error)
  const errorMessage = error?.message ?? ''
  if (error?.message === 'LOGIN_STATUS_INVALID') {
    app.exit(AUTO_CHAT_ERROR_EXIT_CODE.LOGIN_STATUS_INVALID)
    return
  }
  if (error?.message === 'PUPPETEER_IS_NOT_EXECUTABLE') {
    app.exit(AUTO_CHAT_ERROR_EXIT_CODE.PUPPETEER_IS_NOT_EXECUTABLE)
    return
  }
  if (
    errorMessage === 'CANNOT_ENTER_RESUME_PAGE' ||
    errorMessage === 'ATTACHMENT_DELETE_ACTION_NOT_FOUND' ||
    errorMessage === 'ATTACHMENT_UPLOAD_ENTRY_NOT_FOUND' ||
    errorMessage === 'RESUME_UPLOAD_NOT_FINISHED' ||
    errorMessage.startsWith('CANNOT_FIND_RESUME_UPLOAD_INPUT:')
  ) {
    app.exit(AUTO_CHAT_ERROR_EXIT_CODE.BOSS_RESUME_SYNC_PAGE_STRUCTURE_INVALID)
    return
  }
  if (
    error?.message === 'ATTACHMENT_FILE_NOT_FOUND' ||
    error?.message === 'MISSING_ATTACHMENT_FILE'
  ) {
    app.exit(AUTO_CHAT_ERROR_EXIT_CODE.BOSS_RESUME_SYNC_ATTACHMENT_FILE_INVALID)
    return
  }
  app.exit(1)
})

attachListenerForKillSelfOnParentExited()
