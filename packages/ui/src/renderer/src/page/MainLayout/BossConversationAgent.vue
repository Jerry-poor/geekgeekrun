<template>
  <div class="page-wrap flex flex-col of-hidden">
    <div class="config-card">
      <ElForm :model="formContent.autoReminder.openclaw" label-position="top">
        <ElFormItem>
          <ElCheckbox v-model="formContent.autoReminder.openclaw.enabled">
            启用 OpenClaw 接管 BOSS 会话
          </ElCheckbox>
          <div class="form-hint">
            开启后，BOSS 新消息会映射到固定 OpenClaw thread，由 OpenClaw 返回 reply / wait /
            ignore / handoff 动作。
          </div>
        </ElFormItem>
        <div class="form-grid">
          <ElFormItem label="Agent ID">
            <ElInput v-model="formContent.autoReminder.openclaw.agentId" />
          </ElFormItem>
          <ElFormItem label="传输方式">
            <ElSelect v-model="formContent.autoReminder.openclaw.transport">
              <ElOption label="Gateway" value="gateway" />
              <ElOption label="Local CLI" value="local" />
            </ElSelect>
          </ElFormItem>
          <ElFormItem label="超时（秒）">
            <ElInputNumber
              v-model="formContent.autoReminder.openclaw.timeoutSeconds"
              :min="10"
              :max="600"
              :precision="0"
            />
          </ElFormItem>
          <ElFormItem label="低置信度阈值">
            <ElInputNumber
              v-model="formContent.autoReminder.openclaw.lowConfidenceThreshold"
              :min="0"
              :max="1"
              :step="0.05"
              :precision="2"
            />
          </ElFormItem>
        </div>
        <ElFormItem>
          <div class="checkbox-group">
            <ElCheckbox v-model="formContent.autoReminder.openclaw.autoReply">
              自动发送 `reply` 动作
            </ElCheckbox>
            <ElCheckbox v-model="formContent.autoReminder.openclaw.autoWake">
              启动前自动唤醒 OpenClaw gateway
            </ElCheckbox>
          </div>
        </ElFormItem>
        <div class="action-row">
          <ElButton type="primary" :loading="isSaving" @click="handleSave">
            保存配置
          </ElButton>
          <ElButton type="success" :loading="isRunLoading" @click="handleRun">
            启动会话接管
          </ElButton>
          <ElButton :loading="isStopLoading" @click="handleStop">停止</ElButton>
          <ElButton :loading="isRefreshing" @click="refreshAll">刷新会话日志</ElButton>
        </div>
      </ElForm>
    </div>

    <div class="table-layout">
      <div class="table-card">
        <div class="table-title">会话 Session</div>
        <ElTable
          ref="sessionTableRef"
          v-loading="isRefreshing"
          :data="sessionTableData"
          size="small"
          table-layout="auto"
          highlight-current-row
          @current-change="handleSessionChange"
        >
          <ElTableColumn prop="id" label="ID" :width="72" />
          <ElTableColumn prop="status" label="状态" :width="110" />
          <ElTableColumn prop="encryptBossId" label="Boss" min-width="180" show-overflow-tooltip />
          <ElTableColumn prop="encryptJobId" label="Job" min-width="180" show-overflow-tooltip />
          <ElTableColumn
            prop="updatedAt"
            label="更新时间"
            :width="170"
            :formatter="formatTime"
          />
        </ElTable>
        <div class="pagination-row">
          <ElPagination
            v-model:current-page="sessionPagination.pageNo"
            v-model:page-size="sessionPagination.pageSize"
            small
            layout="total, prev, pager, next"
            :total="sessionPagination.totalItemCount"
            @current-change="refreshSessions"
          />
        </div>
      </div>

      <div class="table-card">
        <div class="table-title">
          Turn Log
          <span v-if="selectedSessionId">Session #{{ selectedSessionId }}</span>
        </div>
        <ElTable
          ref="turnTableRef"
          v-loading="isRefreshing"
          :data="turnTableData"
          size="small"
          table-layout="auto"
        >
          <ElTableColumn prop="id" label="ID" :width="72" />
          <ElTableColumn prop="decisionAction" label="动作" :width="90" />
          <ElTableColumn prop="status" label="状态" :width="100" />
          <ElTableColumn prop="confidence" label="置信度" :width="100" />
          <ElTableColumn prop="replyText" label="回复草案" min-width="220" show-overflow-tooltip />
          <ElTableColumn
            prop="createdAt"
            label="创建时间"
            :width="170"
            :formatter="formatTime"
          />
        </ElTable>
        <div class="pagination-row">
          <ElPagination
            v-model:current-page="turnPagination.pageNo"
            v-model:page-size="turnPagination.pageSize"
            small
            layout="total, prev, pager, next"
            :total="turnPagination.totalItemCount"
            @current-change="refreshTurns"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import {
  ElButton,
  ElCheckbox,
  ElForm,
  ElFormItem,
  ElInput,
  ElInputNumber,
  ElMessage,
  ElOption,
  ElPagination,
  ElSelect,
  ElTable,
  ElTableColumn
} from 'element-plus'
import { transformUtcDateToLocalDate } from '@geekgeekrun/utils/date.mjs'

type OpenClawConfig = {
  enabled: boolean
  agentId: string
  transport: 'gateway' | 'local'
  autoWake: boolean
  autoReply: boolean
  lowConfidenceThreshold: number
  timeoutSeconds: number
}

const formContent = ref({
  autoReminder: {
    openclaw: {
      enabled: false,
      agentId: 'boss-chat-agent',
      transport: 'gateway',
      autoWake: true,
      autoReply: true,
      lowConfidenceThreshold: 0.65,
      timeoutSeconds: 120
    } as OpenClawConfig
  }
})

const isSaving = ref(false)
const isRunLoading = ref(false)
const isStopLoading = ref(false)
const isRefreshing = ref(false)

const sessionTableData = ref<any[]>([])
const turnTableData = ref<any[]>([])
const selectedSessionId = ref<number | null>(null)

const sessionPagination = ref({
  pageNo: 1,
  pageSize: 10,
  totalItemCount: 0
})

const turnPagination = ref({
  pageNo: 1,
  pageSize: 10,
  totalItemCount: 0
})

const readBossConfig = async () => {
  const res = await electron.ipcRenderer.invoke('fetch-config-file-content')
  const openclaw = res.config['boss.json']?.autoReminder?.openclaw ?? {}
  formContent.value.autoReminder.openclaw = {
    ...formContent.value.autoReminder.openclaw,
    ...openclaw
  }
}

const handleSave = async () => {
  isSaving.value = true
  try {
    const configPayload = {
      autoReminder: {
        ...(await electron.ipcRenderer.invoke('fetch-config-file-content')).config['boss.json']
          ?.autoReminder,
        openclaw: {
          ...formContent.value.autoReminder.openclaw
        }
      }
    }
    await electron.ipcRenderer.invoke('save-config-file-from-ui', JSON.stringify(configPayload))
    ElMessage.success('OpenClaw 会话接管配置已保存')
  } finally {
    isSaving.value = false
  }
}

const handleRun = async () => {
  isRunLoading.value = true
  try {
    await handleSave()
    await electron.ipcRenderer.invoke('run-boss-conversation-agent')
    ElMessage.success('会话接管 worker 已启动')
  } finally {
    isRunLoading.value = false
  }
}

const handleStop = async () => {
  isStopLoading.value = true
  try {
    await electron.ipcRenderer.invoke('stop-boss-conversation-agent')
    ElMessage.success('会话接管 worker 已停止')
  } finally {
    isStopLoading.value = false
  }
}

const refreshSessions = async () => {
  const { data: res } = await electron.ipcRenderer.invoke('get-conversation-session-list', {
    pageNo: sessionPagination.value.pageNo,
    pageSize: sessionPagination.value.pageSize
  })
  sessionTableData.value = res.data
  sessionPagination.value.totalItemCount = res.totalItemCount
}

const refreshTurns = async () => {
  const { data: res } = await electron.ipcRenderer.invoke('get-conversation-turn-log-list', {
    pageNo: turnPagination.value.pageNo,
    pageSize: turnPagination.value.pageSize,
    sessionId: selectedSessionId.value ?? undefined
  })
  turnTableData.value = res.data
  turnPagination.value.totalItemCount = res.totalItemCount
}

const refreshAll = async () => {
  isRefreshing.value = true
  try {
    await Promise.all([refreshSessions(), refreshTurns()])
  } finally {
    isRefreshing.value = false
  }
}

const handleSessionChange = (row: any | null) => {
  selectedSessionId.value = row?.id ?? null
  turnPagination.value.pageNo = 1
  void refreshTurns()
}

const formatTime = (_row, _col, val) => {
  if (!val) {
    return '-'
  }
  return transformUtcDateToLocalDate(val).format('YYYY-MM-DD HH:mm:ss')
}

onMounted(async () => {
  await readBossConfig()
  await refreshAll()
})
</script>

<style scoped lang="scss">
.page-wrap {
  max-width: 1280px;
  margin: 0 auto;
  padding: 20px;
  gap: 16px;
}

.config-card,
.table-card {
  background: #fff;
  border-radius: 12px;
  padding: 16px;
  box-shadow: 0 6px 18px rgb(34 77 69 / 10%);
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}

.checkbox-group {
  display: flex;
  gap: 20px;
  flex-wrap: wrap;
}

.action-row {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}

.form-hint {
  margin-top: 8px;
  color: #666;
  font-size: 12px;
  line-height: 1.5;
}

.table-layout {
  display: grid;
  grid-template-columns: 1fr 1.2fr;
  gap: 16px;
  min-height: 0;
}

.table-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 12px;
  display: flex;
  justify-content: space-between;
}

.pagination-row {
  display: flex;
  justify-content: flex-end;
  padding-top: 12px;
}

@media (max-width: 1024px) {
  .form-grid,
  .table-layout {
    grid-template-columns: 1fr;
  }
}
</style>
