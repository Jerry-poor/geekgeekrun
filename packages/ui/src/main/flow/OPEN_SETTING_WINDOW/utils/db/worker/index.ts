import 'reflect-metadata'
import { parentPort } from 'node:worker_threads'
import { initDb } from '@geekgeekrun/sqlite-plugin'
import { type DataSource } from 'typeorm'
import { getPublicDbFilePath } from '@geekgeekrun/geek-auto-start-chat-with-boss/runtime-file-utils.mjs'
import { VChatStartupLog } from '@geekgeekrun/sqlite-plugin/dist/entity/VChatStartupLog'
import { VJobLibrary } from '@geekgeekrun/sqlite-plugin/dist/entity/VJobLibrary'
import { VCompanyLibrary } from '@geekgeekrun/sqlite-plugin/dist/entity/VCompanyLibrary'
import { VBossLibrary } from '@geekgeekrun/sqlite-plugin/dist/entity/VBossLibrary'
import { VMarkAsNotSuitLog } from '@geekgeekrun/sqlite-plugin/dist/entity/VMarkAsNotSuitLog'
import { measureExecutionTime } from '../../../../../../common/utils/performance'
import { PageReq, PagedRes } from '../../../../../../common/types/pagination'
import { JobInfoChangeLog } from '@geekgeekrun/sqlite-plugin/dist/entity/JobInfoChangeLog'
import { AutoStartChatRunRecord } from '@geekgeekrun/sqlite-plugin/dist/entity/AutoStartChatRunRecord'
import { ConversationSession } from '@geekgeekrun/sqlite-plugin/dist/entity/ConversationSession'
import { ConversationTurnLog } from '@geekgeekrun/sqlite-plugin/dist/entity/ConversationTurnLog'
import { ChatStartupLog } from '@geekgeekrun/sqlite-plugin/dist/entity/ChatStartupLog'
import { MarkAsNotSuitLog } from '@geekgeekrun/sqlite-plugin/dist/entity/MarkAsNotSuitLog'
import { JobInfo } from '@geekgeekrun/sqlite-plugin/dist/entity/JobInfo'
import { BossInfo } from '@geekgeekrun/sqlite-plugin/dist/entity/BossInfo'
import { CompanyInfo } from '@geekgeekrun/sqlite-plugin/dist/entity/CompanyInfo'

const dbInitPromise = initDb(getPublicDbFilePath())
let dataSource: DataSource | null = null

dbInitPromise.then(
  (_dataSource) => {
    dataSource = _dataSource
    attachMessageHandler()
    parentPort?.postMessage({
      type: 'DB_INIT_SUCCESS'
    })
  },
  (error) => {
    parentPort?.postMessage({
      type: 'DB_INIT_FAIL',
      error
    })
    process.exit(1)
  }
)

const payloadHandler = {
  async getRunStopSummary({ runRecordId }: { runRecordId?: number | null }) {
    const parsedRunRecordId = Number(runRecordId)
    if (!parsedRunRecordId || Number.isNaN(parsedRunRecordId)) {
      return {
        runRecordId: null,
        runRecord: null,
        viewedJobs: {
          total: 0,
          items: []
        },
        greetedJobs: {
          total: 0,
          items: []
        }
      }
    }

    const runRecordRepository = dataSource!.getRepository(AutoStartChatRunRecord)
    const chatStartupLogRepository = dataSource!.getRepository(ChatStartupLog)
    const markAsNotSuitLogRepository = dataSource!.getRepository(MarkAsNotSuitLog)
    const jobInfoRepository = dataSource!.getRepository(JobInfo)
    const bossInfoRepository = dataSource!.getRepository(BossInfo)
    const companyInfoRepository = dataSource!.getRepository(CompanyInfo)

    const runRecord = await runRecordRepository.findOneBy({
      id: parsedRunRecordId
    })

    const [chatStartupLogs, markAsNotSuitLogs] = await Promise.all([
      chatStartupLogRepository.find({
        where: {
          autoStartupChatRecordId: parsedRunRecordId
        },
        order: {
          date: 'DESC'
        }
      }),
      markAsNotSuitLogRepository.find({
        where: {
          autoStartupChatRecordId: parsedRunRecordId
        },
        order: {
          date: 'DESC'
        }
      })
    ])

    const encryptJobIdSet = new Set<string>()
    for (const item of chatStartupLogs) {
      if (item.encryptJobId) {
        encryptJobIdSet.add(item.encryptJobId)
      }
    }
    for (const item of markAsNotSuitLogs) {
      if (item.encryptJobId) {
        encryptJobIdSet.add(item.encryptJobId)
      }
    }

    const encryptJobIds = [...encryptJobIdSet]
    const jobInfoList = encryptJobIds.length
      ? await jobInfoRepository.findBy(
          encryptJobIds.map((encryptJobId) => ({
            encryptJobId
          }))
        )
      : []
    const encryptBossIdSet = new Set(
      jobInfoList.map((it) => it.encryptBossId).filter(Boolean)
    )
    const encryptCompanyIdSet = new Set(
      jobInfoList.map((it) => it.encryptCompanyId).filter(Boolean)
    )
    const [bossInfoList, companyInfoList] = await Promise.all([
      encryptBossIdSet.size
        ? bossInfoRepository.findBy(
            [...encryptBossIdSet].map((encryptBossId) => ({
              encryptBossId
            }))
          )
        : [],
      encryptCompanyIdSet.size
        ? companyInfoRepository.findBy(
            [...encryptCompanyIdSet].map((encryptCompanyId) => ({
              encryptCompanyId
            }))
          )
        : []
    ])

    const jobInfoMap = new Map(jobInfoList.map((it) => [it.encryptJobId, it]))
    const bossInfoMap = new Map(bossInfoList.map((it) => [it.encryptBossId, it]))
    const companyInfoMap = new Map(companyInfoList.map((it) => [it.encryptCompanyId, it]))

    const viewedJobMap = new Map<
      string,
      {
        encryptJobId: string
        jobName: string
        positionName: string
        bossName: string
        companyName: string
        latestActionAt: string | null
        greetedCount: number
        skippedCount: number
        actions: string[]
      }
    >()

    const ensureViewedJobSummary = (encryptJobId: string) => {
      const existing = viewedJobMap.get(encryptJobId)
      if (existing) {
        return existing
      }
      const jobInfo = jobInfoMap.get(encryptJobId)
      const bossInfo = jobInfo?.encryptBossId ? bossInfoMap.get(jobInfo.encryptBossId) : null
      const companyInfo = jobInfo?.encryptCompanyId
        ? companyInfoMap.get(jobInfo.encryptCompanyId)
        : null
      const created = {
        encryptJobId,
        jobName: jobInfo?.jobName ?? '',
        positionName: jobInfo?.positionName ?? '',
        bossName: bossInfo?.name ?? '',
        companyName: companyInfo?.name ?? companyInfo?.brandName ?? '',
        latestActionAt: null,
        greetedCount: 0,
        skippedCount: 0,
        actions: [] as string[]
      }
      viewedJobMap.set(encryptJobId, created)
      return created
    }

    for (const item of chatStartupLogs) {
      const summary = ensureViewedJobSummary(item.encryptJobId)
      summary.greetedCount += 1
      if (!summary.actions.includes('已打招呼')) {
        summary.actions.push('已打招呼')
      }
      const currentDate = item.date ? new Date(item.date).toISOString() : null
      if (currentDate && (!summary.latestActionAt || currentDate > summary.latestActionAt)) {
        summary.latestActionAt = currentDate
      }
    }

    for (const item of markAsNotSuitLogs) {
      const summary = ensureViewedJobSummary(item.encryptJobId)
      summary.skippedCount += 1
      if (!summary.actions.includes('已查看并跳过')) {
        summary.actions.push('已查看并跳过')
      }
      const currentDate = item.date ? new Date(item.date).toISOString() : null
      if (currentDate && (!summary.latestActionAt || currentDate > summary.latestActionAt)) {
        summary.latestActionAt = currentDate
      }
    }

    const viewedItems = [...viewedJobMap.values()].sort((a, b) => {
      return (b.latestActionAt ?? '').localeCompare(a.latestActionAt ?? '')
    })

    const greetedJobMap = new Map<
      string,
      {
        encryptJobId: string
        jobName: string
        positionName: string
        bossName: string
        companyName: string
        latestActionAt: string | null
        greetCount: number
      }
    >()

    for (const item of chatStartupLogs) {
      const existing = greetedJobMap.get(item.encryptJobId)
      const jobInfo = jobInfoMap.get(item.encryptJobId)
      const bossInfo = jobInfo?.encryptBossId ? bossInfoMap.get(jobInfo.encryptBossId) : null
      const companyInfo = jobInfo?.encryptCompanyId
        ? companyInfoMap.get(jobInfo.encryptCompanyId)
        : null
      const currentDate = item.date ? new Date(item.date).toISOString() : null
      if (existing) {
        existing.greetCount += 1
        if (currentDate && (!existing.latestActionAt || currentDate > existing.latestActionAt)) {
          existing.latestActionAt = currentDate
        }
        continue
      }
      greetedJobMap.set(item.encryptJobId, {
        encryptJobId: item.encryptJobId,
        jobName: jobInfo?.jobName ?? '',
        positionName: jobInfo?.positionName ?? '',
        bossName: bossInfo?.name ?? '',
        companyName: companyInfo?.name ?? companyInfo?.brandName ?? '',
        latestActionAt: currentDate,
        greetCount: 1
      })
    }

    const greetedItems = [...greetedJobMap.values()].sort((a, b) => {
      return (b.latestActionAt ?? '').localeCompare(a.latestActionAt ?? '')
    })

    return {
      runRecordId: parsedRunRecordId,
      runRecord: runRecord
        ? {
            id: runRecord.id,
            date: runRecord.date
          }
        : null,
      viewedJobs: {
        total: viewedItems.length,
        items: viewedItems
      },
      greetedJobs: {
        total: greetedItems.length,
        items: greetedItems
      }
    }
  },
  async getAutoStartChatRecord({ pageNo, pageSize }: Partial<PageReq> = {}): Promise<
    PagedRes<VChatStartupLog>
  > {
    if (!pageNo) {
      pageNo = 1
    }
    if (!pageSize) {
      pageSize = 10
    }

    const userRepository = dataSource!.getRepository(VChatStartupLog)!
    const [data, totalItemCount] = await measureExecutionTime(
      userRepository.findAndCount({
        skip: (pageNo - 1) * pageSize,
        take: pageSize,
        order: {
          date: 'DESC'
        }
      })
    )
    return {
      data,
      pageNo,
      totalItemCount
    }
  },
  async getMarkAsNotSuitRecord({ pageNo, pageSize }: Partial<PageReq> = {}): Promise<
    PagedRes<VMarkAsNotSuitLog>
  > {
    if (!pageNo) {
      pageNo = 1
    }
    if (!pageSize) {
      pageSize = 10
    }
    const recordRepository = dataSource!.getRepository(VMarkAsNotSuitLog)!
    const [data, totalItemCount] = await measureExecutionTime(
      recordRepository.findAndCount({
        skip: (pageNo - 1) * pageSize,
        take: pageSize,
        order: {
          date: 'DESC'
        }
      })
    )
    return {
      data,
      pageNo,
      totalItemCount
    }
  },
  async getJobLibrary({ pageNo, pageSize }: Partial<PageReq> = {}): Promise<PagedRes<VJobLibrary>> {
    if (!pageNo) {
      pageNo = 1
    }
    if (!pageSize) {
      pageSize = 10
    }

    const userRepository = dataSource!.getRepository(VJobLibrary)!
    const [data, totalItemCount] = await measureExecutionTime(
      userRepository.findAndCount({
        skip: (pageNo - 1) * pageSize,
        take: pageSize
      })
    )
    return {
      data,
      pageNo,
      totalItemCount
    }
  },
  async getCompanyLibrary({ pageNo, pageSize }: Partial<PageReq> = {}): Promise<
    PagedRes<VCompanyLibrary>
  > {
    if (!pageNo) {
      pageNo = 1
    }
    if (!pageSize) {
      pageSize = 10
    }

    const userRepository = dataSource!.getRepository(VCompanyLibrary)!
    const [data, totalItemCount] = await measureExecutionTime(
      userRepository.findAndCount({
        skip: (pageNo - 1) * pageSize,
        take: pageSize
      })
    )
    return {
      data,
      pageNo,
      totalItemCount
    }
  },
  async getBossLibrary({ pageNo, pageSize }: Partial<PageReq> = {}): Promise<
    PagedRes<VBossLibrary>
  > {
    if (!pageNo) {
      pageNo = 1
    }
    if (!pageSize) {
      pageSize = 10
    }

    const userRepository = dataSource!.getRepository(VBossLibrary)!
    const [data, totalItemCount] = await measureExecutionTime(
      userRepository.findAndCount({
        skip: (pageNo - 1) * pageSize,
        take: pageSize
      })
    )
    return {
      data,
      pageNo,
      totalItemCount
    }
  },
  async getJobHistoryByEncryptId({ encryptJobId }): Promise<JobInfoChangeLog[]> {
    const jobInfoChangeLogRepository = dataSource!.getRepository(JobInfoChangeLog)!
    const data = await measureExecutionTime(
      jobInfoChangeLogRepository.find({
        where: {
          encryptJobId
        }
      })
    )
    return data
  },
  async saveAndGetCurrentRunRecord() {
    const autoStartChatRunRecord = new AutoStartChatRunRecord()
    autoStartChatRunRecord.date = new Date()
    const autoStartChatRunRecordRepository = dataSource!.getRepository(AutoStartChatRunRecord)
    const result = await autoStartChatRunRecordRepository.save(autoStartChatRunRecord)
    return result
  },
  async getConversationSessionList({ pageNo, pageSize }: Partial<PageReq> = {}): Promise<
    PagedRes<ConversationSession>
  > {
    if (!pageNo) {
      pageNo = 1
    }
    if (!pageSize) {
      pageSize = 10
    }

    const repository = dataSource!.getRepository(ConversationSession)!
    const [data, totalItemCount] = await measureExecutionTime(
      repository.findAndCount({
        skip: (pageNo - 1) * pageSize,
        take: pageSize,
        order: {
          updatedAt: 'DESC'
        }
      })
    )
    return {
      data,
      pageNo,
      totalItemCount
    }
  },
  async getConversationTurnLogList({
    pageNo,
    pageSize,
    sessionId
  }: Partial<PageReq> & { sessionId?: number }): Promise<PagedRes<ConversationTurnLog>> {
    if (!pageNo) {
      pageNo = 1
    }
    if (!pageSize) {
      pageSize = 10
    }
    const repository = dataSource!.getRepository(ConversationTurnLog)!
    const [data, totalItemCount] = await measureExecutionTime(
      repository.findAndCount({
        where: sessionId ? { sessionId } : {},
        skip: (pageNo - 1) * pageSize,
        take: pageSize,
        order: {
          createdAt: 'DESC'
        }
      })
    )
    return {
      data,
      pageNo,
      totalItemCount
    }
  }
}

async function attachMessageHandler() {
  parentPort?.on('message', async (event) => {
    const { _uuid, ...restObj } = event
    const { type } = event

    if (!dataSource) {
      await dbInitPromise
    }
    const result = await payloadHandler[type](restObj)
    parentPort?.postMessage({
      _uuid,
      data: result
    })
  })
}
