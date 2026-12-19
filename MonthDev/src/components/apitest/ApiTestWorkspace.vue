<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Clock3,
  Eraser,
  FilePlus2,
  Plus,
  Save,
  Settings2,
  ShieldCheck,
  Trash2,
} from 'lucide-vue-next'
import {
  clearHttpSession,
  createCollection,
  deleteCollection,
  fetchCollection,
  fetchCollections,
  fetchRuns,
  fetchSecretNames,
  newRequest,
  renameCollection,
  runCollection,
  saveCollection,
  saveSecrets,
  sendRequest,
  type ApiCollection,
  type ApiRequest,
  type AuthConfig,
  type CollectionMeta,
  type HttpResponse,
  type RunRecord,
  type SetupConfig,
} from '../../api/apiTests'
import { getErrorMessage } from '../../api/client'
import { useToastStore } from '../../stores/toast'
import UiButton from '../ui/UiButton.vue'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import UiInput from '../ui/UiInput.vue'
import RequestEditor from './RequestEditor.vue'
import ResponsePanel from './ResponsePanel.vue'
import SessionPanel from './SessionPanel.vue'
import VariablesDialog from './VariablesDialog.vue'
import CollectionSettingsDialog from './CollectionSettingsDialog.vue'
import RunReportDialog from './RunReportDialog.vue'
import HistoryDialog from './HistoryDialog.vue'

const props = defineProps<{
  projectId: string
}>()

const toast = useToastStore()

const collections = ref<CollectionMeta[]>([])
const activeName = ref('')
const collection = ref<ApiCollection | null>(null)
const secretNames = ref<string[]>([])
const activeRequestId = ref('')
const loading = ref(true)
const loadingCollection = ref(false)
const saving = ref(false)
const sending = ref(false)
const running = ref(false)
const dirty = ref(false)

const response = ref<HttpResponse | null>(null)
const varsOpen = ref(false)
const settingsOpen = ref(false)
const report = ref<RunRecord | null>(null)
const reportOpen = ref(false)
const historyOpen = ref(false)
const runs = ref<RunRecord[]>([])
const requestCount = computed(() => collection.value?.requests.length ?? 0)
const resultPercent = ref(42)
const dragging = ref(false)
const bodyRef = ref<HTMLElement | null>(null)

const activeRequest = computed<ApiRequest | null>(
  () => collection.value?.requests.find((item) => item.id === activeRequestId.value) ?? null,
)

const protocolClass: Record<string, string> = {
  http: 'is-http',
  ws: 'is-ws',
  sse: 'is-sse',
}

async function openCollection(name: string) {
  loadingCollection.value = true
  loading.value = true
  try {
    const data = await fetchCollection(props.projectId, name)
    activeName.value = data.name
    collection.value = data
    secretNames.value = data.secret_names ?? []
    activeRequestId.value = data.requests[0]?.id ?? ''
    response.value = null
    await nextTick()
    dirty.value = false
  } catch (err) {
    toast.error(getErrorMessage(err))
    collection.value = null
  } finally {
    loading.value = false
    loadingCollection.value = false
  }
}

async function refreshCollections() {
  collections.value = await fetchCollections(props.projectId)
}

async function loadCollections(preferred?: string) {
  try {
    const list = await fetchCollections(props.projectId)
    collections.value = list
    const target =
      preferred && list.some((item) => item.name === preferred)
        ? preferred
        : list.some((item) => item.name === activeName.value)
          ? activeName.value
          : list[0]?.name ?? ''

    if (!target) {
      activeName.value = ''
      collection.value = null
      activeRequestId.value = ''
      loading.value = false
      return
    }
    if (target !== activeName.value || !collection.value) await openCollection(target)
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

async function persist(): Promise<boolean> {
  if (!collection.value) return false
  const current = activeName.value
  const target = collection.value.name.trim()
  saving.value = true
  try {
    let saved: ApiCollection
    if (target && target !== current) {
      saved = await renameCollection(props.projectId, current, target)
    } else {
      saved = await saveCollection(props.projectId, current, collection.value)
    }
    loadingCollection.value = true
    collection.value = { ...saved, secret_names: secretNames.value }
    activeName.value = saved.name
    await nextTick()
    loadingCollection.value = false
    dirty.value = false
    await refreshCollections()
    return true
  } catch (err) {
    toast.error(getErrorMessage(err))
    return false
  } finally {
    saving.value = false
  }
}

async function createNew() {
  try {
    const created = await createCollection(props.projectId, '未命名集合')
    await loadCollections(created.name)
    toast.success('集合已创建')
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

const pendingConfirm = ref<{ title: string; message: string; run: () => void } | null>(null)
const confirmOpen = computed({
  get: () => pendingConfirm.value !== null,
  set: (value: boolean) => {
    if (!value) pendingConfirm.value = null
  },
})
const confirmTitle = computed(() => pendingConfirm.value?.title ?? '')
const confirmMessage = computed(() => pendingConfirm.value?.message ?? '')

function askConfirm(title: string, message: string, run: () => void) {
  pendingConfirm.value = { title, message, run }
}

function runConfirm() {
  const pending = pendingConfirm.value
  pendingConfirm.value = null
  pending?.run()
}

function removeCollection() {
  if (!collection.value) return
  askConfirm('删除集合', `删除集合「${collection.value.name}」？`, doRemoveCollection)
}

async function doRemoveCollection() {
  try {
    await deleteCollection(props.projectId, activeName.value)
    collection.value = null
    activeName.value = ''
    activeRequestId.value = ''
    await loadCollections()
    toast.success('集合已删除')
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

function addRequest() {
  if (!collection.value) return
  const request = newRequest('http')
  collection.value.requests = [...collection.value.requests, request]
  activeRequestId.value = request.id
  response.value = null
}

function deleteRequest(request: ApiRequest) {
  if (!collection.value) return
  askConfirm(
    '删除请求',
    `删除请求「${request.name || '未命名请求'}」？`,
    () => removeRequest(request),
  )
}

function removeRequest(request: ApiRequest) {
  if (!collection.value) return
  const index = collection.value.requests.findIndex((item) => item.id === request.id)
  if (index === -1) return
  collection.value.requests = collection.value.requests.filter((item) => item.id !== request.id)
  if (activeRequestId.value === request.id) {
    const next = collection.value.requests
    activeRequestId.value = (next[index] ?? next[index - 1])?.id ?? ''
    response.value = null
  }
}

async function sendCurrent() {
  const request = activeRequest.value
  if (!request || sending.value) return
  if (!(await persist())) return
  sending.value = true
  try {
    response.value = await sendRequest(props.projectId, activeName.value, request)
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    sending.value = false
  }
}

async function runAll() {
  if (!collection.value || running.value) return
  if (!(await persist())) return
  running.value = true
  try {
    report.value = await runCollection(props.projectId, activeName.value)
    reportOpen.value = true
    await refreshRuns()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    running.value = false
  }
}

async function refreshRuns() {
  try {
    runs.value = await fetchRuns(props.projectId)
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

async function openHistory() {
  await refreshRuns()
  historyOpen.value = true
}

function selectRun(record: RunRecord) {
  report.value = record
  reportOpen.value = true
  historyOpen.value = false
}

async function clearSession() {
  try {
    await clearHttpSession(props.projectId)
    toast.success('会话已清空')
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

interface VariablesPayload {
  variables: Record<string, string>
  secrets: string[]
  secretValues: Record<string, string>
  verify_tls: boolean
}

async function saveVariables(payload: VariablesPayload) {
  if (!collection.value) return
  collection.value.variables = payload.variables
  collection.value.secrets = payload.secrets
  collection.value.verify_tls = payload.verify_tls
  if (!(await persist())) return

  try {
    if (Object.keys(payload.secretValues).length) {
      const result = await saveSecrets(props.projectId, activeName.value, payload.secretValues)
      secretNames.value = result.names
      loadingCollection.value = true
      if (collection.value) collection.value.secret_names = result.names
      await nextTick()
      loadingCollection.value = false
    } else {
      secretNames.value = payload.secrets
    }
    dirty.value = false
    varsOpen.value = false
    toast.success('变量已保存')
  } catch (err) {
    loadingCollection.value = false
    toast.error(getErrorMessage(err))
  }
}

async function saveSettings(payload: { auth: AuthConfig; setup: SetupConfig | null }) {
  if (!collection.value) return
  collection.value.auth = payload.auth
  collection.value.setup = payload.setup
  if (!(await persist())) return
  settingsOpen.value = false
  toast.success('设置已保存')
}

watch(
  () => props.projectId,
  (id) => {
    if (!id) {
      loading.value = false
      return
    }
    activeName.value = ''
    collection.value = null
    activeRequestId.value = ''
    response.value = null
    loadCollections()
  },
  { immediate: true },
)

watch(
  collection,
  () => {
    if (!loadingCollection.value) dirty.value = true
  },
  { deep: true },
)

watch(activeRequestId, () => {
  response.value = null
})

async function selectCollection(name: string) {
  if (name === activeName.value) return
  if (dirty.value && !(await persist())) return
  openCollection(name)
}

async function reloadSecrets() {
  if (!activeName.value) return
  try {
    const result = await fetchSecretNames(props.projectId, activeName.value)
    secretNames.value = result.names
  } catch {
    secretNames.value = []
  }
}

watch(varsOpen, (open) => {
  if (open) reloadSecrets()
})

function onKeydown(event: KeyboardEvent) {
  if (!(event.metaKey || event.ctrlKey)) return
  if (varsOpen.value || settingsOpen.value || reportOpen.value || historyOpen.value) return
  if (event.key === 'Enter') {
    if (activeRequest.value?.protocol === 'http') {
      event.preventDefault()
      sendCurrent()
    }
    return
  }
  if (event.key.toLowerCase() === 's') {
    event.preventDefault()
    if (dirty.value) persist()
  }
}

function onSplitMove(event: MouseEvent) {
  if (!dragging.value) return
  const rect = bodyRef.value?.getBoundingClientRect()
  if (!rect) return
  const next = ((rect.bottom - event.clientY) / rect.height) * 100
  resultPercent.value = Math.min(72, Math.max(24, next))
}

function stopDrag() {
  dragging.value = false
  window.removeEventListener('mousemove', onSplitMove)
  window.removeEventListener('mouseup', stopDrag)
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

function startDrag(event: MouseEvent) {
  event.preventDefault()
  dragging.value = true
  window.addEventListener('mousemove', onSplitMove)
  window.addEventListener('mouseup', stopDrag)
  document.body.style.cursor = 'row-resize'
  document.body.style.userSelect = 'none'
}

function resetSplit() {
  resultPercent.value = 42
}

function nudgeSplit(delta: number) {
  resultPercent.value = Math.min(72, Math.max(24, resultPercent.value + delta))
}

onMounted(() => window.addEventListener('keydown', onKeydown))

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  stopDrag()
})
</script>

<template>
  <section class="api-test">
    <aside class="api-test__side">
      <div class="api-test__side-head">
        <UiButton size="sm" @click="createNew">
          <Plus :size="13" />
          新建集合
        </UiButton>
        <button type="button" class="api-test__icon" title="运行记录" @click="openHistory">
          <Clock3 :size="14" />
        </button>
      </div>

      <div class="api-test__collections">
        <div v-for="meta in collections" :key="meta.name" class="api-test__collection">
          <button
            type="button"
            class="api-test__collection-name"
            :class="{ 'is-active': meta.name === activeName }"
            @click="selectCollection(meta.name)"
          >
            <span class="api-test__collection-text">{{ meta.name }}</span>
            <span class="api-test__count">{{ meta.request_count }}</span>
          </button>

          <template v-if="meta.name === activeName && collection">
            <div
              v-for="item in collection.requests"
              :key="item.id"
              class="api-test__request"
              :class="{ 'is-active': item.id === activeRequestId }"
            >
              <button
                type="button"
                class="api-test__request-main"
                @click="activeRequestId = item.id"
              >
                <span class="api-test__dot" :class="protocolClass[item.protocol]" />
                <span class="api-test__request-name">{{ item.name || '未命名请求' }}</span>
              </button>
              <button
                type="button"
                class="api-test__request-del"
                title="删除请求"
                aria-label="删除请求"
                @click="deleteRequest(item)"
              >
                <Trash2 :size="12" />
              </button>
            </div>
            <button type="button" class="api-test__add-request" @click="addRequest">
              <FilePlus2 :size="12" />
              添加请求
            </button>
          </template>
        </div>

        <p v-if="!collections.length" class="api-test__hint">还没有接口集合</p>
      </div>

      <div class="api-test__side-foot">
        <UiButton size="sm" :loading="running" :disabled="!collection" @click="runAll">
          运行集合
        </UiButton>
      </div>
    </aside>

    <div class="api-test__main">
      <div v-if="loading || !collection" class="api-test__empty">
        <template v-if="loading">加载中…</template>
        <template v-else>
          <p>还没有可用的接口集合</p>
          <UiButton variant="primary" @click="createNew">新建集合</UiButton>
        </template>
      </div>

      <template v-else>
        <header class="api-test__head">
          <div class="api-test__title">
            <UiInput v-model="collection.name" class="api-test__name" placeholder="集合名称" />
            <span v-if="dirty" class="api-test__dirty">未保存</span>
          </div>
          <div class="api-test__head-actions">
            <UiButton size="sm" :loading="saving" :disabled="!dirty" @click="persist">
              <Save :size="12" />
              保存
            </UiButton>
            <span class="api-test__sep" />
            <UiButton size="sm" @click="varsOpen = true">
              <Settings2 :size="12" />
              变量
            </UiButton>
            <UiButton size="sm" @click="settingsOpen = true">
              <ShieldCheck :size="12" />
              鉴权
            </UiButton>
            <span class="api-test__sep" />
            <button type="button" class="api-test__icon" title="清空会话" @click="clearSession">
              <Eraser :size="14" />
            </button>
            <button type="button" class="api-test__icon" title="删除集合" @click="removeCollection">
              <Trash2 :size="14" />
            </button>
          </div>
        </header>

        <div ref="bodyRef" class="api-test__body">
          <div class="api-test__editor">
            <RequestEditor
              v-if="activeRequest"
              :request="activeRequest"
              :collection="collection"
              :sending="sending"
              @send="sendCurrent"
            />
            <div v-else class="api-test__empty">从左侧选择一个请求</div>
          </div>

          <div
            class="api-test__split"
            :class="{ 'is-dragging': dragging }"
            role="separator"
            aria-orientation="horizontal"
            :aria-valuenow="Math.round(resultPercent)"
            tabindex="0"
            title="拖动调整高度，双击复位"
            @mousedown="startDrag"
            @dblclick="resetSplit"
            @keydown.up.prevent="nudgeSplit(4)"
            @keydown.down.prevent="nudgeSplit(-4)"
          />

          <div class="api-test__result" :style="{ flexBasis: `${resultPercent}%` }">
            <ResponsePanel
              v-if="activeRequest && activeRequest.protocol === 'http'"
              :response="response"
              :loading="sending"
            />
            <SessionPanel
              v-else-if="activeRequest"
              :key="`${collection.name}:${activeRequest.id}`"
              :project-id="projectId"
              :collection-name="activeName"
              :request="activeRequest"
            />
            <div v-else class="api-test__empty">没有结果</div>
          </div>
        </div>

        <footer class="api-test__foot">
          <span class="api-test__foot-count">共 {{ requestCount }} 个请求</span>
          <span class="api-test__foot-hint">
            <kbd>Ctrl</kbd>
            <span>/</span>
            <kbd>⌘</kbd>
            <span>+</span>
            <kbd>Enter</kbd>
            <span>发送</span>
          </span>
        </footer>
      </template>
    </div>

    <VariablesDialog
      v-model:visible="varsOpen"
      :collection="collection"
      :secret-names="secretNames"
      @save="saveVariables"
    />

    <CollectionSettingsDialog
      v-model:visible="settingsOpen"
      :collection="collection"
      @save="saveSettings"
    />

    <RunReportDialog v-model:visible="reportOpen" :record="report" />

    <HistoryDialog
      v-model:visible="historyOpen"
      :runs="runs"
      @select="selectRun"
    />

    <UiConfirmDialog
      v-model:visible="confirmOpen"
      :title="confirmTitle"
      confirm-text="删除"
      danger
      @confirm="runConfirm"
    >
      {{ confirmMessage }}
    </UiConfirmDialog>
  </section>
</template>

<style scoped>
.api-test {
  display: flex;
  flex: 1;
  min-height: 0;
  background: var(--surface);
}

.api-test__side {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  width: 248px;
  min-height: 0;
  border-right: 1px solid var(--border);
  background: var(--surface-muted);
}

.api-test__side-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}

.api-test__side-head :deep(.ui-button) {
  flex: 1;
}

.api-test__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.api-test__icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.api-test__collections {
  flex: 1;
  min-height: 0;
  padding: 4px 6px 8px;
  overflow-y: auto;
}

.api-test__collection-name {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.api-test__collection-name:hover:not(.is-active) {
  background: var(--surface-hover);
}

.api-test__collection-name.is-active {
  background: var(--surface-active);
  box-shadow: inset 2px 0 0 var(--accent);
  color: var(--accent-text);
}

.api-test__collection-text {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.api-test__count {
  color: var(--text-subtle);
  font-size: 11px;
}

.api-test__request {
  display: flex;
  align-items: center;
  height: 26px;
  border-radius: 4px;
  color: var(--text);
}

.api-test__request:hover:not(.is-active) {
  background: var(--surface-hover);
}

.api-test__request.is-active {
  background: var(--surface-active);
  color: var(--accent-text);
}

.api-test__request-main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 7px;
  min-width: 0;
  height: 100%;
  padding: 0 4px 0 18px;
  border: none;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.api-test__request-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.api-test__request-del {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-right: 2px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-subtle);
  opacity: 0;
  pointer-events: none;
  cursor: pointer;
}

.api-test__request:hover .api-test__request-del,
.api-test__request.is-active .api-test__request-del,
.api-test__request:focus-within .api-test__request-del {
  opacity: 1;
  pointer-events: auto;
}

.api-test__request-del:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.api-test__dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--cat-neutral);
}

.api-test__dot.is-http {
  background: var(--cat-blue);
}

.api-test__dot.is-ws {
  background: var(--cat-green);
}

.api-test__dot.is-sse {
  background: var(--cat-amber);
}

.api-test__add-request {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  margin: 2px 0 4px 18px;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.api-test__add-request:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.api-test__hint {
  margin: 16px 0;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.api-test__side-foot {
  flex-shrink: 0;
  padding: 8px 10px;
  border-top: 1px solid var(--border);
}

.api-test__side-foot :deep(.ui-button) {
  width: 100%;
}

.api-test__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.api-test__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
}

.api-test__title {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.api-test__name {
  width: 240px;
  max-width: 100%;
}

.api-test__dirty {
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 11px;
  white-space: nowrap;
}

.api-test__head-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
}

.api-test__sep {
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background: var(--border);
}

.api-test__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.api-test__editor {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.api-test__split {
  position: relative;
  flex-shrink: 0;
  height: 7px;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  cursor: row-resize;
  outline: none;
}

.api-test__split::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 30px;
  height: 2px;
  border-radius: 1px;
  background: var(--border-strong);
  transform: translate(-50%, -50%);
}

.api-test__split:hover,
.api-test__split.is-dragging {
  background: var(--accent-soft);
}

.api-test__split:hover::after,
.api-test__split.is-dragging::after,
.api-test__split:focus-visible::after {
  background: var(--accent);
}

.api-test__split:focus-visible {
  box-shadow: inset 0 0 0 1px var(--accent);
}

.api-test__result {
  flex-grow: 0;
  flex-shrink: 0;
  min-height: 0;
  overflow: hidden;
}

.api-test__empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 100%;
  min-height: 80px;
  color: var(--text-muted);
  font-size: 13px;
}

.api-test__empty p {
  margin: 0;
}

.api-test__foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 30px;
  padding: 0 10px;
  border-top: 1px solid var(--border);
  color: var(--text-subtle);
  font-size: 11.5px;
}

.api-test__foot-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.api-test__foot-hint kbd {
  padding: 1px 5px;
  border: 1px solid var(--border);
  border-bottom-color: var(--border-strong);
  border-radius: 3px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 10.5px;
  line-height: 1.4;
}
</style>
