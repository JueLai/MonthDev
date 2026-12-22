<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Bot,
  Cable,
  ChevronRight,
  Clock3,
  Eraser,
  GripVertical,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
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
import AiChatPanel from '../aichat/AiChatPanel.vue'
import { collapseWidth } from '../../utils/collapse'
import CreateCollectionDialog from './CreateCollectionDialog.vue'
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
const createOpen = ref(false)
const creating = ref(false)
const collapsed = ref(false)
const report = ref<RunRecord | null>(null)
const reportOpen = ref(false)
const historyOpen = ref(false)
const runs = ref<RunRecord[]>([])
const requestCount = computed(() => collection.value?.requests.length ?? 0)
const resultPercent = ref(42)
const dragging = ref(false)
const bodyRef = ref<HTMLElement | null>(null)
const keyword = ref('')
const dragId = ref('')
const overId = ref('')
const dropAfter = ref(true)
/** 「八月」对话面板：停靠在测试页右侧，默认展开 */
const chatOpen = ref(true)
const chatExpanded = ref(false)

const activeRequest = computed<ApiRequest | null>(
  () => collection.value?.requests.find((item) => item.id === activeRequestId.value) ?? null,
)

const query = computed(() => keyword.value.trim().toLowerCase())

function requestMatches(item: ApiRequest, value: string) {
  return [item.name ?? '', item.path ?? '', item.method ?? '', item.protocol].some((field) =>
    field.toLowerCase().includes(value),
  )
}

/** 搜索时：集合名命中就不过滤请求，否则按请求名 / 地址 / 方法过滤 */
const requestFilter = computed(() => {
  const value = query.value
  if (!value) return ''
  return activeName.value.toLowerCase().includes(value) ? '' : value
})

const visibleCollections = computed<CollectionMeta[]>(() => {
  const value = query.value
  if (!value) return collections.value
  return collections.value.filter((meta) => {
    if (meta.name.toLowerCase().includes(value)) return true
    if (meta.name !== activeName.value) return false
    return (collection.value?.requests ?? []).some((item) => requestMatches(item, value))
  })
})

const visibleRequests = computed<ApiRequest[]>(() => {
  const list = collection.value?.requests ?? []
  const value = requestFilter.value
  if (!value) return list
  return list.filter((item) => requestMatches(item, value))
})

/** 搜索时强制展开当前集合，否则按折叠状态 */
function isExpanded(name: string) {
  if (name !== activeName.value || !collection.value) return false
  return query.value ? true : !collapsed.value
}

function onRequestDragStart(id: string, event: DragEvent) {
  dragId.value = id
  overId.value = ''
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)
  }
}

function onRequestDragOver(item: ApiRequest, event: DragEvent) {
  if (!dragId.value || dragId.value === item.id) {
    overId.value = ''
    return
  }
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  dropAfter.value = event.clientY - rect.top >= rect.height / 2
  overId.value = item.id
}

function onRequestDrop() {
  const from = dragId.value
  const target = overId.value
  const after = dropAfter.value
  onRequestDragEnd()
  const list = collection.value?.requests
  if (!collection.value || !list || !from || !target || from === target) return
  if (!list.some((item) => item.id === from) || !list.some((item) => item.id === target)) return
  const next = list.filter((item) => item.id !== from)
  const moved = list.find((item) => item.id === from)
  if (!moved) return
  const at = next.findIndex((item) => item.id === target)
  if (at === -1) return
  next.splice(after ? at + 1 : at, 0, moved)
  collection.value.requests = next
}

function onRequestDragEnd() {
  dragId.value = ''
  overId.value = ''
}

const protocolClass: Record<string, string> = {
  http: 'is-http',
  ws: 'is-ws',
  sse: 'is-sse',
}

/** 列表里的接口类型标签：HTTP 显示方法名，其余显示协议名 */
function methodLabel(item: ApiRequest): string {
  if (item.protocol === 'http') return (item.method || 'GET').toUpperCase()
  return item.protocol.toUpperCase()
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
    loading.value = false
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

function createNew() {
  createOpen.value = true
}

async function doCreate(name: string) {
  if (creating.value) return
  creating.value = true
  try {
    const created = await createCollection(props.projectId, name)
    createOpen.value = false
    collapsed.value = false
    await loadCollections(created.name)
    toast.success(`集合「${created.name}」已创建`)
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    creating.value = false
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
  if (name === activeName.value) {
    collapsed.value = !collapsed.value
    return
  }
  if (dirty.value && !(await persist())) return
  collapsed.value = false
  openCollection(name)
}

function selectRequest(id: string) {
  activeRequestId.value = id
  collapsed.value = false
}

/** 八月回答结束后重新读盘：集合可能被 Agent 改过；本地有未保存修改时不覆盖，而是先提示 */
async function syncFromDisk() {
  if (loadingCollection.value || saving.value) return
  if (dirty.value) {
    toast.info('八月可能改动了集合：先保存或放弃当前修改，再看最新内容')
    return
  }
  try {
    const list = await fetchCollections(props.projectId)
    collections.value = list
    if (!activeName.value || !list.some((item) => item.name === activeName.value)) {
      await loadCollections()
      return
    }
    const data = await fetchCollection(props.projectId, activeName.value)
    loadingCollection.value = true
    collection.value = data
    secretNames.value = data.secret_names ?? []
    await nextTick()
    loadingCollection.value = false
    if (!data.requests.some((item) => item.id === activeRequestId.value)) {
      activeRequestId.value = data.requests[0]?.id ?? ''
    }
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

function toggleChat() {
  chatOpen.value = !chatOpen.value
  if (!chatOpen.value) chatExpanded.value = false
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
        <h2 class="api-test__side-title">接口集合</h2>
        <button type="button" class="api-test__icon" title="运行记录" @click="openHistory">
          <Clock3 :size="14" />
        </button>
        <button type="button" class="api-test__icon" title="新建集合" @click="createNew">
          <Plus :size="15" />
        </button>
      </div>

      <div v-if="collections.length" class="api-test__search">
        <Search class="api-test__search-icon" :size="13" />
        <input
          v-model="keyword"
          class="api-test__search-input"
          type="search"
          placeholder="搜索集合或请求"
          aria-label="搜索集合或请求"
        />
        <button
          v-if="keyword"
          type="button"
          class="api-test__search-clear"
          aria-label="清除搜索"
          @click="keyword = ''"
        >
          <X :size="12" />
        </button>
      </div>

      <div class="api-test__collections">
        <div v-for="meta in visibleCollections" :key="meta.name" class="api-test__group">
          <button
            type="button"
            class="api-test__collection-name"
            :class="{ 'is-active': meta.name === activeName }"
            :title="meta.name === activeName ? '收起 / 展开请求' : meta.name"
            @click="selectCollection(meta.name)"
          >
            <ChevronRight
              class="api-test__caret"
              :class="{ 'is-open': isExpanded(meta.name) }"
              :size="13"
            />
            <span class="api-test__collection-text">{{ meta.name }}</span>
            <span class="api-test__count">{{ meta.request_count }}</span>
          </button>

          <template v-if="meta.name === activeName && collection && isExpanded(meta.name)">
            <div
              v-for="item in visibleRequests"
              :key="item.id"
              class="api-test__request"
              :class="{
                'is-active': item.id === activeRequestId,
                'is-dragging': dragId === item.id,
                'is-drop-before': overId === item.id && !dropAfter,
                'is-drop-after': overId === item.id && dropAfter,
              }"
              draggable="true"
              @dragstart="onRequestDragStart(item.id, $event)"
              @dragover="onRequestDragOver(item, $event)"
              @drop.prevent="onRequestDrop"
              @dragend="onRequestDragEnd"
            >
              <GripVertical class="api-test__grip" :size="12" />
              <button
                type="button"
                class="api-test__request-main"
                @click="selectRequest(item.id)"
              >
                <span class="api-test__method" :class="protocolClass[item.protocol]">
                  {{ methodLabel(item) }}
                </span>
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
            <p v-if="!visibleRequests.length && requestFilter" class="api-test__side-hint">
              没有匹配的请求
            </p>
            <button
              v-if="!requestFilter"
              type="button"
              class="api-test__add-request"
              @click="addRequest"
            >
              <Cable :size="13" />
              添加请求
            </button>
          </template>
        </div>

        <p v-if="!collections.length" class="api-test__side-hint">
          还没有集合，点右上角 ＋ 新建一个
        </p>
        <p v-else-if="!visibleCollections.length" class="api-test__side-hint">
          没有匹配「{{ keyword.trim() }}」的集合
        </p>
      </div>

      <div v-if="collections.length" class="api-test__side-foot">
        <UiButton size="sm" :loading="running" :disabled="!collection" @click="runAll">
          运行整个集合
        </UiButton>
      </div>
    </aside>

    <div class="api-test__main">
      <div v-if="loading || !collection" class="api-test__blank">
        <template v-if="loading">加载中…</template>
        <template v-else>
          <h2 class="api-test__blank-title">还没有接口集合</h2>
          <p class="api-test__blank-text">
            集合把一组接口请求、变量和鉴权放在一起。新建一个集合，填上地址就能发送。
          </p>
          <UiButton variant="primary" @click="createNew">
            <Plus :size="13" />
            新建集合
          </UiButton>
          <UiButton v-if="!chatOpen" variant="ghost" @click="toggleChat">
            <Bot :size="14" />
            或让八月帮我建
          </UiButton>
          <ol class="api-test__steps">
            <li>新建集合，给它起个名字</li>
            <li>在左侧添加请求，填上接口地址</li>
            <li>点「发送」看响应，用「断言」检查结果</li>
          </ol>
        </template>
      </div>

      <template v-else>
        <header class="api-test__head">
          <div class="api-test__title">
            <UiInput v-model="collection.name" class="api-test__name" placeholder="集合名称" />
            <span v-if="dirty" class="api-test__dirty" title="有未保存的修改">
              <span class="api-test__dirty-dot" />
              未保存
            </span>
          </div>
          <div class="api-test__head-actions">
            <button
              type="button"
              class="api-test__icon api-test__icon--agent"
              :class="{ 'is-active': chatOpen }"
              :title="chatOpen ? '收起八月' : '让八月帮忙测接口'"
              @click="toggleChat"
            >
              <Bot :size="15" />
            </button>
            <span class="api-test__sep" />
            <UiButton v-if="dirty" size="sm" variant="primary" :loading="saving" @click="persist">
              保存
            </UiButton>
            <button type="button" class="api-test__icon" title="变量" @click="varsOpen = true">
              <Settings2 :size="14" />
            </button>
            <button
              type="button"
              class="api-test__icon"
              title="鉴权与初始化"
              @click="settingsOpen = true"
            >
              <ShieldCheck :size="14" />
            </button>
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
            <div v-else class="api-test__empty">
              <p>从左侧选择一个请求</p>
              <UiButton size="sm" @click="addRequest">
                <Cable :size="13" />
                新建请求
              </UiButton>
            </div>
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
            <span>发送请求</span>
          </span>
        </footer>
      </template>
    </div>

    <Transition v-bind="collapseWidth">
      <AiChatPanel
        v-if="chatOpen"
        :project-id="projectId"
        scope="apitest"
        :expanded="chatExpanded"
        @expand="chatExpanded = true"
        @restore="chatExpanded = false"
        @close="toggleChat"
        @apitest-sync="syncFromDisk"
      />
    </Transition>

    <CreateCollectionDialog
      v-model:visible="createOpen"
      :creating="creating"
      :existing="collections.map((item) => item.name)"
      @create="doCreate"
    />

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
  color: var(--text);
  font-size: 13px;
}

/* ---------- 侧栏 ---------- */
.api-test__side {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  width: 244px;
  min-height: 0;
  border-right: 1px solid var(--border);
  background: var(--bg);
}

.api-test__side-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  padding: 10px 10px 6px 14px;
}

.api-test__side-title {
  flex: 1;
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.02em;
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
  color: var(--text-subtle);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.api-test__icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}

/* 八月对话面板开关：打开时以强调色标出 */
.api-test__icon--agent.is-active {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.api-test__search {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 28px;
  margin: 0 8px 6px;
  padding: 0 6px 0 8px;
  border-radius: 4px;
  background: var(--surface-hover);
  transition: box-shadow 120ms ease, background-color 120ms ease;
}

.api-test__search:focus-within {
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.api-test__search-icon {
  flex-shrink: 0;
  color: var(--text-subtle);
}

.api-test__search-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
}

.api-test__search-input:focus {
  outline: none;
}

.api-test__search-input::placeholder {
  color: var(--text-subtle);
}

.api-test__search-input::-webkit-search-cancel-button {
  appearance: none;
}

.api-test__search-clear {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.api-test__search-clear:hover {
  background: var(--surface-active);
  color: var(--text);
}

.api-test__collections {
  flex: 1;
  min-height: 0;
  padding: 2px 8px 10px;
  overflow-y: auto;
}

.api-test__group + .api-test__group {
  margin-top: 1px;
}

.api-test__collection-name {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
  height: 28px;
  padding: 0 8px 0 2px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.api-test__collection-name:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.api-test__collection-name.is-active {
  color: var(--text);
  font-weight: 600;
}

.api-test__caret {
  flex-shrink: 0;
  color: var(--text-subtle);
  transition: transform 140ms ease;
}

.api-test__caret.is-open {
  transform: rotate(90deg);
}

.api-test__collection-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  padding-left: 4px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.api-test__count {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
  font-weight: 400;
}

.api-test__request {
  position: relative;
  display: flex;
  align-items: center;
  height: 28px;
  margin-top: 1px;
  border-radius: 4px;
  color: var(--text-muted);
  transition: background-color 120ms ease, opacity 120ms ease;
}

.api-test__request.is-dragging {
  opacity: 0.4;
}

/* 拖动时的插入位置提示：纯色细线，不带描边 */
.api-test__request.is-drop-before::before,
.api-test__request.is-drop-after::after {
  content: '';
  position: absolute;
  right: 6px;
  left: 6px;
  height: 2px;
  background: var(--accent);
  pointer-events: none;
}

.api-test__request.is-drop-before::before {
  top: -1px;
}

.api-test__request.is-drop-after::after {
  bottom: -1px;
}

.api-test__grip {
  position: absolute;
  top: 50%;
  left: 4px;
  color: var(--text-subtle);
  opacity: 0;
  pointer-events: none;
  transform: translateY(-50%);
  transition: opacity 120ms ease;
}

.api-test__request:hover .api-test__grip,
.api-test__request.is-dragging .api-test__grip {
  opacity: 1;
}

.api-test__request:hover:not(.is-active) {
  background: var(--surface-hover);
}

.api-test__request.is-active {
  background: var(--surface-active);
  color: var(--text);
  font-weight: 500;
}

.api-test__request-main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 100%;
  padding: 0 4px 0 18px;
  border: none;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 13px;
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
  margin-right: 3px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-subtle);
  opacity: 0;
  pointer-events: none;
  cursor: pointer;
  transition: opacity 120ms ease;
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

/* 接口类型标签：等宽小字，按协议上色，紧跟在图标后不留多余空隙 */
.api-test__method {
  flex-shrink: 0;
  color: var(--cat-neutral);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  white-space: nowrap;
}

.api-test__method.is-http {
  color: var(--cat-blue);
}

.api-test__method.is-ws {
  color: var(--cat-green);
}

.api-test__method.is-sse {
  color: var(--cat-amber);
}

.api-test__add-request {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  margin: 2px 0 4px 20px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.api-test__add-request:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.api-test__side-hint {
  margin: 12px 6px;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.api-test__side-foot {
  flex-shrink: 0;
  padding: 10px 12px;
  border-top: 1px solid var(--border);
}

.api-test__side-foot :deep(.ui-button) {
  width: 100%;
}

/* ---------- 主区 ---------- */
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
  height: 44px;
  padding: 0 10px 0 14px;
  border-bottom: 1px solid var(--border);
}

.api-test__title {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.api-test__name.ui-input {
  width: 260px;
  max-width: 100%;
  height: 28px;
  padding: 0 6px;
  border-color: transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
}

.api-test__name.ui-input:hover {
  background: var(--surface-hover);
}

.api-test__name.ui-input:focus {
  border-color: transparent;
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.api-test__dirty {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 11px;
  white-space: nowrap;
}

.api-test__dirty-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.api-test__head-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
}

.api-test__sep {
  width: 1px;
  height: 16px;
  margin: 0 5px;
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
  height: 9px;
  border: none;
  border-top: 1px solid var(--border);
  background: var(--bg);
  cursor: row-resize;
  outline: none;
  transition: background-color 120ms ease;
}

.api-test__split::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 26px;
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
  min-height: 120px;
  color: var(--text-subtle);
  font-size: 13px;
}

.api-test__empty p {
  margin: 0;
}

.api-test__blank {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  color: var(--text-subtle);
  font-size: 13px;
  text-align: center;
}

.api-test__blank-title {
  margin: 0;
  color: var(--text);
  font-size: 17px;
  font-weight: 600;
}

.api-test__blank-text {
  max-width: 380px;
  margin: 0;
  color: var(--text-muted);
  line-height: 1.7;
}

.api-test__steps {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 300px;
  margin: 12px 0 0;
  padding: 14px 16px 14px 30px;
  border: 1px solid var(--border);
  border-radius: 0;
  background: var(--bg);
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.6;
  text-align: left;
}

.api-test__foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 30px;
  padding: 0 14px;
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
  border: none;
  border-radius: 3px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 10.5px;
  line-height: 1.5;
}

/* ---------- 统一控件形态 ----------
   规则：带 1px 描边的容器一律直角；需要圆角的控件用底色区分，不描边。
   这里覆盖整个 apitest 模块内的公共控件（含子组件内部）。 */
.api-test :deep(.ui-button) {
  border-color: transparent;
  border-radius: 4px;
  font-size: 13px;
}

.api-test :deep(.ui-button--secondary) {
  background: transparent;
  color: var(--text-muted);
}

.api-test :deep(.ui-button--secondary:hover:not(:disabled)) {
  background: var(--surface-hover);
  color: var(--text);
}

.api-test :deep(.ui-input),
.api-test :deep(.ui-textarea),
.api-test :deep(.ui-select__trigger),
.api-test :deep(.ui-number),
.api-test :deep(.ui-password) {
  border-color: transparent;
  border-radius: 4px;
  background: var(--surface-muted);
  font-size: 13px;
}

.api-test :deep(.ui-number__input),
.api-test :deep(.ui-password__input) {
  font-size: 13px;
}

.api-test :deep(.ui-input:hover),
.api-test :deep(.ui-textarea:hover),
.api-test :deep(.ui-select__trigger:hover:not(:disabled)),
.api-test :deep(.ui-number:hover),
.api-test :deep(.ui-password:hover) {
  border-color: transparent;
  background: var(--surface-hover);
}

.api-test :deep(.ui-input:focus),
.api-test :deep(.ui-textarea:focus),
.api-test :deep(.ui-select__trigger:focus-visible),
.api-test :deep(.ui-number:focus-within),
.api-test :deep(.ui-password:focus-within) {
  border-color: transparent;
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
</style>

<style>
/* 接口测试模块：对话框内容会 Teleport 到 body，无法用 .api-test 限定，
   这里用 .apitest-dialog 前缀统一公共控件形态：
   带 1px 描边的一律直角，需要圆角的靠底色区分、不描边。 */
.apitest-dialog .ui-button.ui-button {
  border-color: transparent;
  border-radius: 4px;
  font-size: 13px;
}

.apitest-dialog .ui-button--secondary.ui-button--secondary {
  background: transparent;
  color: var(--text-muted);
}

.apitest-dialog .ui-button--secondary.ui-button--secondary:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.apitest-dialog .ui-input.ui-input,
.apitest-dialog .ui-textarea.ui-textarea,
.apitest-dialog .ui-select__trigger.ui-select__trigger,
.apitest-dialog .ui-number.ui-number,
.apitest-dialog .ui-password.ui-password {
  border-color: transparent;
  border-radius: 4px;
  background: var(--surface-muted);
  font-size: 13px;
}

.apitest-dialog .ui-input.ui-input:hover,
.apitest-dialog .ui-textarea.ui-textarea:hover,
.apitest-dialog .ui-select__trigger.ui-select__trigger:hover:not(:disabled),
.apitest-dialog .ui-number.ui-number:hover,
.apitest-dialog .ui-password.ui-password:hover {
  background: var(--surface-hover);
}

.apitest-dialog .ui-input.ui-input:focus,
.apitest-dialog .ui-textarea.ui-textarea:focus,
.apitest-dialog .ui-select__trigger.ui-select__trigger:focus-visible,
.apitest-dialog .ui-number.ui-number:focus-within,
.apitest-dialog .ui-password.ui-password:focus-within {
  border-color: transparent;
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

/* 下拉菜单是浮层：靠阴影分层，不再叠加描边 */
.apitest-menu.ui-select__menu {
  border-color: transparent;
  border-radius: 6px;
}
</style>