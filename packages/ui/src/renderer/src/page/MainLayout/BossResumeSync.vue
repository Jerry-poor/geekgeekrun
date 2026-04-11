<template>
  <div class="page-wrap">
    <el-card shadow="never" class="panel">
      <div class="header">
        <div>
          <h1>附件简历更新</h1>
          <p>先删旧附件，再上传新文件。</p>
        </div>
        <el-tag :type="isRunning ? 'warning' : lastExitCode === 0 ? 'success' : 'info'">
          {{ statusText }}
        </el-tag>
      </div>

      <el-form label-width="110px" class="form">
        <el-form-item label="简历文件">
          <div class="file-row">
            <el-input
              v-model="attachmentFilePath"
              placeholder="请选择 PDF / DOC / DOCX 文件"
              readonly
            />
            <el-button :disabled="isRunning" @click="handleChooseFile">选择文件</el-button>
          </div>
        </el-form-item>
        <el-form-item label="当前状态">
          <div class="status-text">{{ lastStatusText }}</div>
        </el-form-item>
      </el-form>

      <div class="ops">
        <el-button type="primary" :disabled="isRunning" @click="handleStart">开始更新</el-button>
        <el-button :disabled="!isRunning" @click="handleStop">停止任务</el-button>
      </div>

      <div class="hint">
        <div>运行流程：</div>
        <ol>
          <li>从 Boss 顶栏右上角的“简历”入口进入简历页</li>
          <li>在右侧“附件管理”卡片中锁定旧附件简历文件行</li>
          <li>点击该文件行最右侧三点菜单并删除旧附件</li>
          <li>点击“附件管理”卡片右上角“+”上传新文件</li>
          <li>保存最新 Cookie / localStorage</li>
        </ol>
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { gtagRenderer } from '@renderer/utils/gtag'
import { AUTO_CHAT_ERROR_EXIT_CODE } from '../../../../common/enums/auto-start-chat'

const { ipcRenderer } = electron
const attachmentFilePath = ref('')
const isRunning = ref(false)
const isStopping = ref(false)
const runRecordId = ref<number | null>(null)
const lastExitCode = ref<number | null>(null)
const lastStatusText = ref('等待开始')

const statusText = computed(() => {
  if (isRunning.value) {
    return '运行中'
  }
  if (lastExitCode.value === 0) {
    return '已完成'
  }
  if (lastExitCode.value && lastExitCode.value !== 0) {
    return `已退出 ${lastExitCode.value}`
  }
  return '未运行'
})

function getExitMessage(code?: number | null) {
  if (code === AUTO_CHAT_ERROR_EXIT_CODE.LOGIN_STATUS_INVALID) {
    return 'Boss 登录状态失效，请先重新登录'
  }
  if (code === AUTO_CHAT_ERROR_EXIT_CODE.PUPPETEER_IS_NOT_EXECUTABLE) {
    return '未找到可用浏览器，请先完成浏览器配置'
  }
  if (code === AUTO_CHAT_ERROR_EXIT_CODE.BOSS_RESUME_SYNC_ATTACHMENT_FILE_INVALID) {
    return '简历文件不存在或不可用，请重新选择文件'
  }
  if (code === AUTO_CHAT_ERROR_EXIT_CODE.BOSS_RESUME_SYNC_PAGE_STRUCTURE_INVALID) {
    return '未能定位“附件管理”卡片、删除入口或上传入口，可能是 Boss 页面结构已变化'
  }
  return `任务退出，code=${code ?? 'unknown'}`
}

async function handleChooseFile() {
  gtagRenderer('boss_resume_sync_choose_file_clicked')
  const chooseResult = await ipcRenderer.invoke('choose-file', {
    fileChooserConfig: {
      properties: ['openFile'],
      filters: [
        { name: '简历文件', extensions: ['pdf', 'doc', 'docx'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
  })
  if (chooseResult.canceled || !chooseResult.filePaths?.length) {
    return
  }
  attachmentFilePath.value = chooseResult.filePaths[0]
  lastStatusText.value = `已选择：${attachmentFilePath.value}`
}

async function handleStart() {
  if (!attachmentFilePath.value.trim()) {
    ElMessage.error('请先选择简历文件')
    return
  }
  gtagRenderer('boss_resume_sync_start_clicked')
  isRunning.value = true
  isStopping.value = false
  lastExitCode.value = null
  lastStatusText.value = '任务已启动'
  try {
    const { runRecordId: rrId } = await ipcRenderer.invoke('run-boss-resume-sync', {
      attachmentFilePath: attachmentFilePath.value
    })
    runRecordId.value = rrId
  } catch (err) {
    isRunning.value = false
    lastStatusText.value = err instanceof Error ? err.message : '启动失败'
    gtagRenderer('boss_resume_sync_start_failed', { err: lastStatusText.value })
    console.error(err)
  }
}

async function handleStop() {
  gtagRenderer('boss_resume_sync_stop_clicked')
  isStopping.value = true
  await ipcRenderer.invoke('stop-boss-resume-sync', {
    runRecordId: runRecordId.value
  })
}

const handleWorkerExited = (_: unknown, payload: { workerId?: string; code?: number }) => {
  if (payload?.workerId !== 'bossResumeSyncMain') {
    return
  }
  isRunning.value = false
  isStopping.value = false
  lastExitCode.value = payload?.code ?? null
  if (payload?.code === 0) {
    lastStatusText.value = '附件简历更新完成'
    ElMessage.success('附件简历更新完成')
  } else {
    lastStatusText.value = getExitMessage(payload?.code)
    ElMessage.error(lastStatusText.value)
  }
}

ipcRenderer.on('worker-exited', handleWorkerExited)

onUnmounted(() => {
  ipcRenderer.removeListener('worker-exited', handleWorkerExited)
})

onMounted(() => {
  gtagRenderer('boss_resume_sync_page_view')
})
</script>

<style scoped lang="scss">
.page-wrap {
  padding: 24px;
  height: 100%;
  overflow: auto;
  background: radial-gradient(circle at top right, rgba(47, 170, 158, 0.12), transparent 34%),
    linear-gradient(180deg, #f7fbfa 0%, #eef6f3 100%);
}

.panel {
  max-width: 920px;
  margin: 0 auto;
  border-radius: 20px;
  border: 1px solid rgba(47, 170, 158, 0.16);
  box-shadow: 0 18px 40px rgba(47, 87, 82, 0.08);
}

.header {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 24px;

  h1 {
    margin: 0 0 8px;
    font-size: 28px;
    line-height: 1.2;
    color: #173834;
  }

  p {
    margin: 0;
    color: #5d746f;
  }
}

.form {
  :deep(.el-form-item) {
    margin-bottom: 18px;
  }
}

.file-row {
  display: flex;
  gap: 12px;
  width: 100%;
}

.status-text {
  color: #2d4a46;
  word-break: break-all;
}

.ops {
  display: flex;
  gap: 12px;
  margin-top: 8px;
}

.hint {
  margin-top: 24px;
  padding: 16px 18px;
  border-radius: 16px;
  background: rgba(47, 170, 158, 0.08);
  color: #355852;

  ol {
    margin: 8px 0 0;
    padding-left: 20px;
  }
}
</style>
