import { AUTO_CHAT_ERROR_EXIT_CODE } from '../../common/enums/auto-start-chat'
import { daemonEE, sendToDaemon } from '../flow/OPEN_SETTING_WINDOW/connect-to-daemon'
import { saveAndGetCurrentRunRecord } from '../flow/OPEN_SETTING_WINDOW/utils/db'
import minimist from 'minimist'

export async function runCommon({
  mode,
  extraArgs,
  extraEnv
}: {
  mode: string
  extraArgs?: string[]
  extraEnv?: Record<string, string>
}) {
  return await runCommonWithOptions({ mode, extraArgs, extraEnv })
}

export async function runCommonWithOptions({
  mode,
  extraArgs = [],
  extraEnv = {}
}: {
  mode: string
  extraArgs?: string[]
  extraEnv?: Record<string, string>
}) {
  await sendToDaemon(
    {
      type: 'user-process-register'
    },
    {
      needCallback: true
    }
  )
  const taskList = (
    await sendToDaemon(
      {
        type: 'get-status'
      },
      {
        needCallback: true
      }
    )
  )?.workers
  const runningTask = taskList?.find((it) => it.workerId === mode)
  if (runningTask) {
    const commandlineArgs = minimist(runningTask.args ?? [])
    const runRecordId = Number(commandlineArgs['run-record-id'])
    console.log('任务已在运行中')
    return {
      runRecordId,
      isAlreadyRunning: true
    }
  }
  const currentRunRecord = (await saveAndGetCurrentRunRecord())?.data
  const subProcessEnv = {
    ...process.env,
    ...extraEnv,
    GEEKGEEKRUND_NO_AUTO_RESTART_EXIT_CODE: [
      AUTO_CHAT_ERROR_EXIT_CODE.PUPPETEER_IS_NOT_EXECUTABLE,
      AUTO_CHAT_ERROR_EXIT_CODE.LOGIN_STATUS_INVALID,
      AUTO_CHAT_ERROR_EXIT_CODE.LLM_UNAVAILABLE,
      AUTO_CHAT_ERROR_EXIT_CODE.BOSS_RESUME_SYNC_ATTACHMENT_FILE_INVALID,
      AUTO_CHAT_ERROR_EXIT_CODE.BOSS_RESUME_SYNC_PAGE_STRUCTURE_INVALID
    ].join(',')
  }
  const electronAppPath = process.argv[1]
  const args =
    electronAppPath && electronAppPath !== process.argv[0]
      ? [
          electronAppPath,
          `--mode=${mode}`,
          `--run-record-id=${currentRunRecord?.id || 0}`,
          ...extraArgs
        ]
      : [`--mode=${mode}`, `--run-record-id=${currentRunRecord?.id || 0}`, ...extraArgs]
  await sendToDaemon(
    {
      type: 'start-worker',
      workerId: mode,
      command: process.argv[0],
      args,
      env: subProcessEnv
    },
    {
      needCallback: true
    }
  )
  daemonEE.on('message', (message) => {
    if (message.type === 'worker-exited') {
      if (
        message.workerId === mode &&
        !message.restarting &&
        globalThis.GEEKGEEKRUN_PROCESS_ROLE !== 'ui'
      ) {
        process.exit(0)
      }
    }
  })
  return {
    runRecordId: currentRunRecord?.id
  }
}
