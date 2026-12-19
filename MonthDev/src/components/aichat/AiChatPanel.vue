<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowUp,
  Bot,
  ChevronDown,
  FoldHorizontal,
  History,
  ListTree,
  LoaderCircle,
  MessageSquare,
  Minimize2,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  UnfoldHorizontal,
  X,
} from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiSelect from '../ui/UiSelect.vue'
import AiChatBlockItem from './AiChatBlock.vue'
import AiBrandWordmark from './AiBrandWordmark.vue'
import AiMessageBar from './AiMessageBar.vue'
import AiModelDialog from './AiModelDialog.vue'
import { getErrorMessage } from '../../api/client'
import type { AiChatSession, AiModelConfig } from '../../api/aiChat'
import type { AiChatBlock, AiChatMessage } from '../../stores/aiChat'
import { useAiChatStore } from '../../stores/aiChat'
import { useToastStore } from '../../stores/toast'

const props = withDefaults(defineProps<{ projectId: string; expanded?: boolean }>(), {
  expanded: false,
})
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'expand'): void
  (e: 'restore'): void
  (e: 'open-file', path: string): void
  (e: 'open-diff', payload: { path: string; original: string; modified: string }): void
}>()

const store = useAiChatStore()
const toast = useToastStore()

const draft = ref('')
const scroller = ref<HTMLElement | null>(null)
const modelDialog = ref(false)
const composer = ref<HTMLFormElement | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)

/** 输入框默认高度，拖拽调高时作为最小高度 */
const MIN_INPUT_HEIGHT = 40
const inputHeight = ref(MIN_INPUT_HEIGHT)
/** 输入框是否处于拖拽最大高度，用于视口变化时重新计算高度 */
const inputMaxed = ref(false)
const inputChrome = ref(0)

function maxInputHeight() {
  return Math.max(MIN_INPUT_HEIGHT, Math.round(window.innerHeight / 2) - inputChrome.value)
}

const CONTENT_WIDE_KEY = 'monthdev.ai.contentWide'

function readContentWide() {
  try {
    return localStorage.getItem(CONTENT_WIDE_KEY) === '1'
  } catch {
    // 本地存储不可用时默认固定宽度居中
    return false
  }
}

/** 对话主体内容区：false 固定最大宽度居中，true 无限延展铺满面板 */
const contentWide = ref(readContentWide())

watch(contentWide, (wide) => {
  try {
    localStorage.setItem(CONTENT_WIDE_KEY, wide ? '1' : '0')
  } catch {
    // 本地存储不可用时忽略
  }
})

function startInputResize(event: PointerEvent) {
  if (event.button !== 0) return
  const box = composer.value
  const textarea = input.value
  if (!box || !textarea) return

  const startY = event.clientY
  const startHeight = textarea.offsetHeight
  // 除输入框外的工具栏等固定占用高度，用于确保整个输入框不超过页面一半
  inputChrome.value = Math.max(0, box.offsetHeight - textarea.offsetHeight)
  document.body.classList.add('is-resizing-row')

  function handleMove(moveEvent: PointerEvent) {
    const next = startHeight + startY - moveEvent.clientY
    const maxHeight = maxInputHeight()
    inputHeight.value = Math.min(maxHeight, Math.max(MIN_INPUT_HEIGHT, next))
    inputMaxed.value = next >= maxHeight
  }

  function stopResize() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stopResize)
    document.body.classList.remove('is-resizing-row')
  }

  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stopResize)
}

const MIN_WIDTH = 300
/** 分栏模式下左侧保留的最小宽度，继续拖宽则切换为仅显示对话面板 */
const MIN_LEFT_WIDTH = 420
const WIDTH_KEY = 'monthdev.ai.width'

function readWidth() {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY))
    if (Number.isFinite(value) && value >= MIN_WIDTH) {
      return Math.min(value, Math.max(MIN_WIDTH, window.innerWidth - MIN_LEFT_WIDTH))
    }
  } catch {
    // 本地存储不可用时使用默认宽度
  }
  return 380
}

const width = ref(readWidth())
const viewportWidth = ref(window.innerWidth)

/** 分栏模式下对话面板可拖到的最大宽度（超过后左侧区域收起） */
function splitLimit() {
  const sessions = sessionsOpen.value ? sessionsWidth.value : 0
  return Math.max(MIN_WIDTH, viewportWidth.value - MIN_LEFT_WIDTH - sessions)
}

const maxWidth = computed(() => splitLimit())

function setWidth(next: number) {
  width.value = Math.min(splitLimit(), Math.max(MIN_WIDTH, next))
}

function clampWidthToViewport() {
  if (!props.expanded) width.value = Math.min(width.value, splitLimit())
}

function handleViewportResize() {
  viewportWidth.value = window.innerWidth
  clampWidthToViewport()
  if (inputMaxed.value) inputHeight.value = maxInputHeight()
}

function persistWidth() {
  try {
    localStorage.setItem(WIDTH_KEY, String(width.value))
  } catch {
    // 本地存储不可用时忽略
  }
}

function startResize(event: PointerEvent) {
  if (event.button !== 0 || props.expanded) return

  const startX = event.clientX
  const startWidth = width.value
  document.body.classList.add('is-resizing')

  function handleMove(moveEvent: PointerEvent) {
    const next = startWidth + startX - moveEvent.clientX
    // 拖到左侧区域无法保留最小宽度时，切换为仅保留对话面板
    if (next > splitLimit()) {
      stopResize()
      emit('expand')
      return
    }
    setWidth(next)
  }

  function stopResize() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stopResize)
    document.body.classList.remove('is-resizing')
    persistWidth()
  }

  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stopResize)
}

function handleResizeKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return

  event.preventDefault()
  const next = width.value + (event.key === 'ArrowLeft' ? 16 : -16)
  if (next > splitLimit()) {
    emit('expand')
    return
  }
  setWidth(next)
  persistWidth()
}

const SESSIONS_WIDTH_KEY = 'monthdev.ai.sessionsWidth'
const SESSIONS_OPEN_KEY = 'monthdev.ai.sessionsOpen'
const MIN_SESSIONS_WIDTH = 150
const MAX_SESSIONS_WIDTH = 420
const DEFAULT_SESSIONS_WIDTH = 240

function readSessionsWidth() {
  try {
    const value = Number(localStorage.getItem(SESSIONS_WIDTH_KEY))
    if (Number.isFinite(value) && value >= MIN_SESSIONS_WIDTH) {
      return Math.min(value, MAX_SESSIONS_WIDTH)
    }
  } catch {
    // 本地存储不可用时使用默认宽度
  }
  return DEFAULT_SESSIONS_WIDTH
}

function readSessionsOpen() {
  try {
    return localStorage.getItem(SESSIONS_OPEN_KEY) === '1'
  } catch {
    return false
  }
}

const sessionsWidth = ref(readSessionsWidth())

function persistSessionsWidth() {
  try {
    localStorage.setItem(SESSIONS_WIDTH_KEY, String(sessionsWidth.value))
  } catch {
    // 本地存储不可用时忽略
  }
}

function startSessionsResize(event: PointerEvent) {
  if (event.button !== 0) return

  const startX = event.clientX
  const startWidth = sessionsWidth.value
  document.body.classList.add('is-resizing')

  function handleMove(moveEvent: PointerEvent) {
    // 会话列表在右侧，分隔条向左拖变宽
    const next = startWidth + (startX - moveEvent.clientX)
    if (next < MIN_SESSIONS_WIDTH) {
      sessionsOpen.value = false
      stopResize()
      return
    }
    sessionsWidth.value = Math.min(MAX_SESSIONS_WIDTH, next)
  }

  function stopResize() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stopResize)
    document.body.classList.remove('is-resizing')
    persistSessionsWidth()
  }

  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stopResize)
}

function handleSessionsResizeKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return

  event.preventDefault()
  const next = sessionsWidth.value + (event.key === 'ArrowLeft' ? 16 : -16)
  if (next < MIN_SESSIONS_WIDTH) {
    sessionsOpen.value = false
    return
  }
  sessionsWidth.value = Math.min(MAX_SESSIONS_WIDTH, next)
  persistSessionsWidth()
}

const MODE_OPTIONS = [
  { label: 'Agent', value: 'agent', icon: Bot },
  { label: 'Chat', value: 'chat', icon: MessageSquare },
] as const

const APPROVAL_OPTIONS = [
  { label: '需审批', value: 'ask', icon: ShieldAlert },
  { label: '自动审批', value: 'auto', icon: ShieldCheck },
] as const

const messages = computed(() => store.messages(props.projectId))
const sessions = computed(() => store.sessionList(props.projectId))
const activeSessionId = computed(() => store.activeSessionId(props.projectId))
const busy = computed(() => store.isBusy(props.projectId))
/** 新对话空状态下输入框垂直居中显示 */
const composerCentered = computed(() => messages.value.length === 0)
const currentMode = computed(() => store.mode(props.projectId))
const currentApproval = computed(() => store.approvalMode(props.projectId))

const modelOptions = computed(() => [
  ...store.models.map((item) => ({ label: item.name, value: item.id, icon: Sparkles })),
  { label: '接入模型…', value: '__add__', icon: Plus },
])

const modelValue = computed({
  get: () => store.selectedModelId,
  set: (value: string) => {
    if (value === '__add__') {
      modelDialog.value = true
      return
    }
    store.selectModel(value)
  },
})

const approvalValue = computed({
  get: () => currentApproval.value,
  set: (value: string) => store.setApprovalMode(props.projectId, value as 'auto' | 'ask'),
})

const modeValue = computed({
  get: () => currentMode.value,
  set: (value: string) => {
    if (busy.value) return
    store.setMode(props.projectId, value as 'agent' | 'chat')
  },
})

const MAX_IMAGES = 6
const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_IMAGE_SIDE = 1600

const attachments = ref<string[]>([])
const dragging = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const canSend = computed(
  () => (Boolean(draft.value.trim()) || attachments.value.length > 0) && !busy.value,
)

async function scrollToBottom() {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

function pickImages() {
  if (busy.value) return
  fileInput.value?.click()
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片解析失败'))
    image.src = src
  })
}

/** 读取图片并压缩到适合模型请求的大小，避免 base64 过大。 */
async function prepareImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('仅支持图片文件')
  if (file.size > MAX_IMAGE_BYTES) throw new Error('单张图片不能超过 20MB')
  const dataUrl = await readFileAsDataUrl(file)
  if (file.type === 'image/gif') return dataUrl

  const image = await loadImageElement(dataUrl)
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.width, image.height))
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) return dataUrl

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.width * scale))
  canvas.height = Math.max(1, Math.round(image.height * scale))
  const context = canvas.getContext('2d')
  if (!context) return dataUrl
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

async function addFiles(files: File[]) {
  const images = files.filter((file) => file.type.startsWith('image/'))
  if (!images.length) return
  const remain = MAX_IMAGES - attachments.value.length
  if (remain <= 0) {
    toast.error(`最多添加 ${MAX_IMAGES} 张图片`)
    return
  }
  for (const file of images.slice(0, remain)) {
    try {
      const url = await prepareImage(file)
      if (attachments.value.length >= MAX_IMAGES) break
      attachments.value = [...attachments.value, url]
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '图片处理失败')
    }
  }
}

function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  void addFiles(files)
}

function removeAttachment(index: number) {
  attachments.value = attachments.value.filter((_, itemIndex) => itemIndex !== index)
}

function handlePaste(event: ClipboardEvent) {
  if (busy.value) return
  const files = Array.from(event.clipboardData?.items ?? [])
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file))
  if (!files.length) return
  event.preventDefault()
  void addFiles(files)
}

function handleDragOver(event: DragEvent) {
  if (busy.value) return
  event.preventDefault()
  dragging.value = true
}

function handleDragLeave(event: DragEvent) {
  const current = event.currentTarget as HTMLElement | null
  const next = event.relatedTarget as Node | null
  if (current && next && current.contains(next)) return
  dragging.value = false
}

function handleDrop(event: DragEvent) {
  dragging.value = false
  if (busy.value) return
  void addFiles(Array.from(event.dataTransfer?.files ?? []))
}

function submit() {
  if (!canSend.value) return
  const text = draft.value
  const images = [...attachments.value]
  draft.value = ''
  attachments.value = []
  void store.send(props.projectId, text, images)
  void scrollToBottom()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    submit()
  }
}

const sessionsOpen = ref(readSessionsOpen())

watch(sessionsOpen, (open) => {
  try {
    localStorage.setItem(SESSIONS_OPEN_KEY, open ? '1' : '0')
  } catch {
    // 本地存储不可用时忽略
  }
})

// 退出全宽模式恢复分栏时默认占视窗三分之一；其余情况把宽度收回到当前视口允许的分栏上限
watch(
  () => props.expanded,
  (expanded, wasExpanded) => {
    if (expanded) return
    if (wasExpanded) {
      width.value = Math.min(splitLimit(), Math.max(MIN_WIDTH, Math.round(viewportWidth.value / 3)))
      persistWidth()
      return
    }
    clampWidthToViewport()
  },
)

const editingId = ref('')
const editingTitle = ref('')
const editingInput = ref<HTMLInputElement | null>(null)
const deleteTarget = ref<AiChatSession | null>(null)
const deleting = ref(false)
let renameBusy = false

function setEditingInput(element: unknown) {
  editingInput.value = element instanceof HTMLInputElement ? element : null
}

function formatSessionTime(value: string) {
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return ''
  const now = new Date()
  const sameDay =
    time.getFullYear() === now.getFullYear() &&
    time.getMonth() === now.getMonth() &&
    time.getDate() === now.getDate()
  const hh = String(time.getHours()).padStart(2, '0')
  const mm = String(time.getMinutes()).padStart(2, '0')
  if (sameDay) return `${hh}:${mm}`
  return `${time.getMonth() + 1}/${time.getDate()}`
}

function startNewChat() {
  if (busy.value) return
  store.newChat(props.projectId)
  editingId.value = ''
  deleteTarget.value = null
}

async function selectSession(sessionId: string) {
  if (busy.value || sessionId === activeSessionId.value) return
  try {
    await store.openSession(props.projectId, sessionId)
    editingId.value = ''
    void scrollToBottom()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function startRename(session: AiChatSession) {
  if (busy.value) return
  editingId.value = session.id
  editingTitle.value = session.title || '新对话'
  await nextTick()
  editingInput.value?.focus()
  editingInput.value?.select()
}

function cancelRename() {
  editingId.value = ''
}

async function commitRename() {
  const sessionId = editingId.value
  if (!sessionId || renameBusy) return
  const title = editingTitle.value.trim()
  editingId.value = ''
  if (!title) return
  const current = sessions.value.find((item) => item.id === sessionId)
  if (current && current.title === title) return
  renameBusy = true
  try {
    await store.renameSession(props.projectId, sessionId, title)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    renameBusy = false
  }
}

function askDelete(session: AiChatSession) {
  if (busy.value) return
  deleteTarget.value = session
}

function cancelDelete() {
  if (deleting.value) return
  deleteTarget.value = null
}

function handleDeleteVisible(value: boolean) {
  if (!value) cancelDelete()
}

async function confirmDelete() {
  const target = deleteTarget.value
  if (!target || deleting.value) return
  deleting.value = true
  try {
    await store.deleteSession(props.projectId, target.id)
    deleteTarget.value = null
    if (editingId.value === target.id) editingId.value = ''
    void scrollToBottom()
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    deleting.value = false
  }
}

async function loadProjectChats(projectId: string) {
  try {
    await store.loadSessions(projectId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
  void scrollToBottom()
}

async function decide(approvalId: string, approved: boolean) {
  try {
    await store.approve(props.projectId, approvalId, approved)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

interface BlockEntry {
  block: AiChatBlock
  index: number
}

interface MessageView {
  message: AiChatMessage
  /** 中间执行过程：思考、工具调用与过程说明，统一收进外层折叠 */
  process: BlockEntry[]
  /** 最终汇报：最后一次不再调用工具后的文本，直接展示在对话中 */
  answer: BlockEntry[]
}

/**
 * 拆分消息块：有工具调用时，把最后一个工具之后的连续文本视为最终汇报，
 * 其余块（思考、中间说明、工具卡片）都归入执行过程。
 */
function splitMessage(message: AiChatMessage): { process: BlockEntry[]; answer: BlockEntry[] } {
  const blocks = message.blocks
  if (!blocks.some((block) => block.type === 'tool')) {
    return { process: [], answer: blocks.map((block, index) => ({ block, index })) }
  }
  let cut = blocks.length
  while (cut > 0 && blocks[cut - 1].type === 'text') cut -= 1
  return {
    process: blocks.slice(0, cut).map((block, index) => ({ block, index })),
    answer: blocks.slice(cut).map((block, index) => ({ block, index: cut + index })),
  }
}

const messageViews = computed<MessageView[]>(() =>
  messages.value.map((message) => ({ message, ...splitMessage(message) })),
)

/** 外层执行过程默认折叠，按消息记录手动展开状态 */
const expandedProcesses = ref<Set<string>>(new Set())

function toggleProcess(messageId: string) {
  const next = new Set(expandedProcesses.value)
  if (next.has(messageId)) next.delete(messageId)
  else next.add(messageId)
  expandedProcesses.value = next
}

function processSummary(process: BlockEntry[]): string {
  const tools = process.filter((entry) => entry.block.type === 'tool').length
  return tools > 0 ? `${tools} 项操作` : '思考过程'
}

// 流式过程中每秒刷新一次，用于实时显示执行过程耗时
const now = ref(Date.now())
let elapsedTimer: number | undefined

watch(
  () => messages.value.some((message) => message.streaming),
  (streaming) => {
    if (elapsedTimer !== undefined) {
      window.clearInterval(elapsedTimer)
      elapsedTimer = undefined
    }
    if (!streaming) return
    now.value = Date.now()
    elapsedTimer = window.setInterval(() => {
      now.value = Date.now()
    }, 1000)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (elapsedTimer !== undefined) window.clearInterval(elapsedTimer)
  window.removeEventListener('resize', handleViewportResize)
})

/** 本轮执行耗时：结束后取记录值，流式过程中按当前时间实时计算 */
function messageElapsed(message: AiChatMessage): number {
  if (message.durationMs !== undefined) return message.durationMs
  if (message.streaming && message.startedAt) return Math.max(0, now.value - message.startedAt)
  return 0
}

function formatDuration(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

function messageModel(message: AiChatMessage): AiModelConfig | null {
  const id = message.modelId || store.selectedModelId
  return store.models.find((item) => item.id === id) ?? null
}

async function handleRetry(messageId: string) {
  try {
    await store.retry(props.projectId, messageId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function handleFork(messageId: string) {
  try {
    const created = await store.forkSession(props.projectId, messageId)
    if (created) toast.success('已 Fork 新对话')
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

/** 输出未结束时自动展开执行过程；结束后自动折叠，待审批操作始终强制展开 */
function processExpanded(view: MessageView): boolean {
  if (view.message.streaming || expandedProcesses.value.has(view.message.id)) return true
  return view.message.blocks.some(
    (block) => block.type === 'tool' && block.approval?.state === 'pending',
  )
}

// 消息内容、工具状态或流式标记变化时都滚动到底部
watch(
  [() => messages.value, busy],
  () => {
    void scrollToBottom()
  },
  { deep: true },
)

watch(
  () => props.projectId,
  (projectId) => {
    editingId.value = ''
    deleteTarget.value = null
    void loadProjectChats(projectId)
  },
)

onMounted(async () => {
  window.addEventListener('resize', handleViewportResize)
  try {
    await store.loadModels()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
  await loadProjectChats(props.projectId)
})
</script>

<template>
  <div class="ai-chat-shell" :class="{ 'is-expanded': expanded }">
    <aside
      class="ai-chat"
      :class="{ 'is-wide-content': contentWide, 'is-composer-centered': composerCentered }"
      :style="expanded ? undefined : { width: `${width}px` }"
    >
      <div
        v-if="!expanded"
        class="ai-chat__splitter"
        role="separator"
        aria-orientation="vertical"
        :aria-valuemin="MIN_WIDTH"
        :aria-valuemax="maxWidth"
        :aria-valuenow="width"
        tabindex="0"
        @pointerdown.prevent="startResize"
        @keydown="handleResizeKey"
      />
      <header class="ai-chat__head">
        <div class="ai-chat__top">
          <span class="ai-chat__badge">
            <Sparkles :size="13" />
          </span>
          <span class="ai-chat__name">July</span>
          <button
            type="button"
            class="ai-chat__icon"
            title="新建对话"
            :disabled="busy"
            @click="startNewChat"
          >
            <SquarePen :size="13" />
          </button>
          <button
            type="button"
            class="ai-chat__icon"
            :class="{ 'is-active': sessionsOpen }"
            title="历史会话"
            @click="sessionsOpen = !sessionsOpen"
          >
            <History :size="13" />
          </button>
          <button
            type="button"
            class="ai-chat__icon"
            :class="{ 'is-active': contentWide }"
            :title="contentWide ? '内容区固定宽度居中' : '内容区延展至全宽'"
            @click="contentWide = !contentWide"
          >
            <FoldHorizontal v-if="contentWide" :size="13" />
            <UnfoldHorizontal v-else :size="13" />
          </button>
          <button
            v-if="expanded"
            type="button"
            class="ai-chat__icon"
            title="恢复分栏"
            @click="emit('restore')"
          >
            <Minimize2 :size="13" />
          </button>
          <button type="button" class="ai-chat__icon" title="关闭面板" @click="emit('close')">
            <X :size="14" />
          </button>
        </div>
      </header>

      <div ref="scroller" class="ai-chat__body">
        <template v-for="view in messageViews" :key="view.message.id">
          <div v-if="view.message.role === 'user'" class="ai-chat__user">
            <div v-if="view.message.images?.length" class="ai-chat__user-images">
              <img
                v-for="(src, imageIndex) in view.message.images"
                :key="imageIndex"
                class="ai-chat__user-image"
                :src="src"
                alt="上传的图片"
              />
            </div>
            <span v-if="view.message.text" class="ai-chat__user-text">{{
              view.message.text
            }}</span>
          </div>

          <div v-else class="ai-chat__answer">
            <div v-if="view.process.length" class="ai-chat__process">
              <button
                type="button"
                class="ai-chat__process-head"
                :aria-expanded="processExpanded(view)"
                @click="toggleProcess(view.message.id)"
              >
                <ListTree :size="12" class="ai-chat__process-icon" />
                <span class="ai-chat__process-title">执行过程</span>
                <span class="ai-chat__process-meta">
                  {{ processSummary(view.process) }}
                  <template v-if="messageElapsed(view.message) > 0">
                    · 耗时 {{ formatDuration(messageElapsed(view.message)) }}
                  </template>
                </span>
                <LoaderCircle
                  v-if="view.message.streaming"
                  :size="12"
                  class="ai-chat__spin"
                />
                <ChevronDown
                  :size="12"
                  class="ai-chat__process-chevron"
                  :class="{ 'is-collapsed': !processExpanded(view) }"
                />
              </button>
              <div v-if="processExpanded(view)" class="ai-chat__process-body">
                <template
                  v-for="entry in view.process"
                  :key="entry.block.type === 'tool' ? entry.block.id : entry.index"
                >
                  <AiChatBlockItem
                    :block="entry.block"
                    :streaming="
                      view.message.streaming && entry.index === view.message.blocks.length - 1
                    "
                    @approve="decide"
                    @open-file="emit('open-file', $event)"
                    @open-diff="emit('open-diff', $event)"
                  />
                </template>
              </div>
            </div>

            <template v-for="entry in view.answer" :key="entry.index">
              <AiChatBlockItem
                :block="entry.block"
                :streaming="
                  view.message.streaming && entry.index === view.message.blocks.length - 1
                "
                @approve="decide"
                @open-file="emit('open-file', $event)"
                @open-diff="emit('open-diff', $event)"
              />
            </template>

            <span v-if="view.message.streaming" class="ai-chat__caret" aria-hidden="true" />
            <p v-if="view.message.error" class="ai-chat__error">{{ view.message.error }}</p>

            <AiMessageBar
              v-if="view.message.role === 'assistant' && !view.message.streaming"
              :message="view.message"
              :model="messageModel(view.message)"
              :busy="busy"
              @retry="handleRetry(view.message.id)"
              @fork="handleFork(view.message.id)"
            />
          </div>
        </template>

        <div v-if="busy" class="ai-chat__typing">
          <LoaderCircle :size="12" class="ai-chat__spin" />
          {{ currentMode === 'agent' ? 'Agent 正在处理…' : '正在回答…' }}
        </div>
      </div>

      <footer class="ai-chat__foot">
        <AiBrandWordmark v-if="!messages.length" class="ai-chat__welcome" />
        <p v-if="!messages.length" class="ai-chat__slogan">相信自己，剩下交给时间</p>
        <form
          ref="composer"
          class="ai-chat__composer"
          :class="{ 'is-dragging': dragging }"
          @submit.prevent="submit()"
          @paste="handlePaste"
          @dragover="handleDragOver"
          @dragleave="handleDragLeave"
          @drop.prevent="handleDrop"
        >
          <div
            class="ai-chat__input-resize"
            role="separator"
            aria-orientation="horizontal"
            aria-label="拖拽调整输入框高度"
            title="拖拽调整输入框高度"
            @pointerdown.prevent="startInputResize"
          />
          <input
            ref="fileInput"
            class="ai-chat__file"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            @change="handleFileChange"
          />

          <div v-if="attachments.length" class="ai-chat__attachments">
            <div v-for="(src, index) in attachments" :key="index" class="ai-chat__attachment">
              <img :src="src" alt="待发送图片" />
              <button
                type="button"
                class="ai-chat__attachment-remove"
                title="移除图片"
                :disabled="busy"
                @click="removeAttachment(index)"
              >
                <X :size="10" />
              </button>
            </div>
          </div>

          <textarea
            ref="input"
            v-model="draft"
            class="ai-chat__input"
            rows="2"
            :style="{ height: `${inputHeight}px` }"
            :placeholder="
              dragging
                ? '松开以上传图片'
                : currentMode === 'agent'
                  ? '描述要实现的功能或要修复的问题…'
                  : '询问项目里的代码或实现…'
            "
            @keydown="handleKeydown"
          />

          <div class="ai-chat__toolbar">
            <div class="ai-chat__tools">
              <button
                type="button"
                class="ai-chat__tool-btn"
                title="上传图片（支持粘贴、拖拽）"
                :disabled="busy"
                @click="pickImages"
              >
                <Plus :size="16" />
              </button>
              <UiSelect
                v-if="currentMode === 'agent'"
                v-model="approvalValue"
                class="ai-chat__tool-select"
                menu-class="ai-chat__tool-menu"
                :options="[...APPROVAL_OPTIONS]"
                :disabled="busy"
              />
              <UiSelect
                v-model="modeValue"
                class="ai-chat__tool-select"
                menu-class="ai-chat__tool-menu"
                :options="[...MODE_OPTIONS]"
                :disabled="busy"
              />
              <UiSelect
                v-model="modelValue"
                class="ai-chat__tool-select is-model"
                menu-class="ai-chat__tool-menu"
                :options="modelOptions"
                placeholder="默认模型"
              />
            </div>

            <UiButton
              v-if="busy"
              variant="secondary"
              size="sm"
              type="button"
              @click="store.stop(props.projectId)"
            >
              <Square :size="11" />
              停止
            </UiButton>
            <button
              v-else
              type="submit"
              class="ai-chat__send"
              title="发送"
              :disabled="!canSend"
            >
              <ArrowUp :size="15" />
            </button>
          </div>
        </form>
      </footer>

      <AiModelDialog v-model:visible="modelDialog" />

      <UiDialog
        :visible="Boolean(deleteTarget)"
        title="删除会话"
        :icon="Trash2"
        :width="400"
        @update:visible="handleDeleteVisible"
      >
        <p class="ai-chat__confirm">
          确定删除会话“{{ deleteTarget?.title || '未命名对话' }}”？消息记录与图片会一并删除，且不可恢复。
        </p>
        <template #actions>
          <UiButton variant="secondary" :disabled="deleting" @click="cancelDelete">取消</UiButton>
          <UiButton variant="danger" :loading="deleting" @click="confirmDelete">删除</UiButton>
        </template>
      </UiDialog>
    </aside>

    <template v-if="sessionsOpen">
      <div
        class="ai-chat__sessions-splitter"
        role="separator"
        aria-orientation="vertical"
        :aria-valuemin="MIN_SESSIONS_WIDTH"
        :aria-valuemax="MAX_SESSIONS_WIDTH"
        :aria-valuenow="sessionsWidth"
        tabindex="0"
        @pointerdown.prevent="startSessionsResize"
        @keydown="handleSessionsResizeKey"
      />
      <aside
        class="ai-chat__sessions-panel"
        :style="{ width: `${sessionsWidth}px` }"
        aria-label="会话历史"
      >
        <div class="ai-chat__sessions-head">
          <span class="ai-chat__sessions-title">会话历史</span>
          <button
            type="button"
            class="ai-chat__icon"
            title="新建对话"
            :disabled="busy"
            @click="startNewChat"
          >
            <SquarePen :size="13" />
          </button>
          <button
            type="button"
            class="ai-chat__icon"
            title="关闭会话列表"
            @click="sessionsOpen = false"
          >
            <X :size="13" />
          </button>
        </div>
        <div class="ai-chat__sessions">
          <div
            v-for="session in sessions"
            :key="session.id"
            class="ai-chat__session"
            :class="{ 'is-active': session.id === activeSessionId }"
          >
            <input
              v-if="editingId === session.id"
              :ref="setEditingInput"
              v-model="editingTitle"
              class="ai-chat__session-input"
              maxlength="120"
              @keydown.enter.prevent="commitRename"
              @keydown.esc.prevent="cancelRename"
              @blur="commitRename"
            />
            <template v-else>
              <button
                type="button"
                class="ai-chat__session-open"
                :disabled="busy"
                title="单击切换，双击重命名"
                @click="selectSession(session.id)"
                @dblclick.prevent="startRename(session)"
              >
                <span class="ai-chat__session-title">{{ session.title || '未命名对话' }}</span>
                <span class="ai-chat__session-time">{{ formatSessionTime(session.updated_at) }}</span>
              </button>
              <button
                type="button"
                class="ai-chat__session-action"
                title="重命名"
                :disabled="busy"
                @click.stop="startRename(session)"
              >
                <Pencil :size="11" />
              </button>
              <button
                type="button"
                class="ai-chat__session-action is-danger"
                title="删除会话"
                :disabled="busy"
                @click.stop="askDelete(session)"
              >
                <Trash2 :size="11" />
              </button>
            </template>
          </div>
          <p v-if="!sessions.length" class="ai-chat__sessions-empty">暂无历史会话</p>
        </div>
      </aside>
    </template>
  </div>
</template>

<style scoped>
/* 对话框与会话列表共用的外层容器，横向 flex 排布 */
.ai-chat-shell {
  display: flex;
  flex-shrink: 0;
  min-height: 0;
}

/* 全宽模式：隐藏左侧区域后对话面板占满剩余空间 */
.ai-chat-shell.is-expanded {
  flex: 1;
  min-width: 0;
}

.ai-chat-shell.is-expanded .ai-chat {
  flex: 1;
  width: auto;
  min-width: 0;
}

.ai-chat {
  position: relative;
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  width: 380px;
  min-width: 0;
  border-left: 1px solid var(--border);
  background: var(--surface);
}

.ai-chat__splitter {
  position: absolute;
  top: 0;
  bottom: 0;
  left: -4px;
  z-index: 5;
  width: 8px;
  cursor: col-resize;
  touch-action: none;
}

.ai-chat__splitter::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 3px;
  width: 1px;
  background: transparent;
  transition: background-color 150ms ease;
}

.ai-chat__splitter:hover::after,
.ai-chat__splitter:focus-visible::after {
  background: var(--accent);
}

.ai-chat__splitter:focus-visible {
  outline: none;
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__splitter::after {
    transition: none;
  }
}

.ai-chat__head {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  justify-content: center;
  height: 34px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.ai-chat__top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ai-chat__badge {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text);
}

.ai-chat__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-chat__icon:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.ai-chat__icon:disabled {
  opacity: 0.4;
  cursor: default;
}

.ai-chat__icon.is-active {
  background: var(--surface-hover);
  color: var(--accent);
}

/* 拖动分隔条调整会话列表宽度，向左拖变宽，拖到最小宽度以下自动收起 */
.ai-chat__sessions-splitter {
  position: relative;
  z-index: 5;
  flex-shrink: 0;
  width: 0;
  cursor: col-resize;
  touch-action: none;
}

/* 拖拽热区以绝对定位覆盖在分界线上，不占据布局宽度，避免对话区与会话列表之间出现空白 */
.ai-chat__sessions-splitter::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -4px;
  width: 8px;
}

.ai-chat__sessions-splitter::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 1px;
  background: transparent;
  transition: background-color 150ms ease;
}

.ai-chat__sessions-splitter:hover::after,
.ai-chat__sessions-splitter:focus-visible::after {
  background: var(--accent);
}

.ai-chat__sessions-splitter:focus-visible {
  outline: none;
}

/* 会话列表：与对话框同属 .ai-chat-shell，flex 排在右侧，列表内部滚动 */
.ai-chat__sessions-panel {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  width: 240px;
  min-height: 0;
  border-left: 1px solid var(--border);
  background: var(--surface);
  animation: ai-chat-sessions-in 140ms ease-out;
}

@keyframes ai-chat-sessions-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.ai-chat__sessions-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  height: 34px;
  padding: 0 6px 0 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.ai-chat__sessions-title {
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
}

.ai-chat__sessions {
  flex: 1;
  min-height: 0;
  padding: 4px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.ai-chat__session {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 30px;
  padding: 0 4px 0 8px;
  border-radius: 5px;
  transition: background-color 150ms ease;
}

.ai-chat__session:hover {
  background: var(--surface-hover);
}

.ai-chat__session.is-active {
  background: var(--accent-soft);
}

.ai-chat__session-open {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  height: 30px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.ai-chat__session-open:disabled {
  cursor: default;
}

.ai-chat__session-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__session.is-active .ai-chat__session-title {
  font-weight: 500;
}

.ai-chat__session-time {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 10.5px;
}

.ai-chat__session-action {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  opacity: 0;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    opacity 150ms ease;
}

.ai-chat__session:hover .ai-chat__session-action,
.ai-chat__session.is-active .ai-chat__session-action,
.ai-chat__session-action:focus-visible {
  opacity: 1;
}

.ai-chat__session-action:hover:not(:disabled) {
  background: var(--surface-active);
  color: var(--text);
}

.ai-chat__session-action.is-danger:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.ai-chat__session-action:disabled {
  opacity: 0.35;
  cursor: default;
}

.ai-chat__session-input {
  flex: 1;
  min-width: 0;
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  outline: none;
}

.ai-chat__sessions-empty {
  margin: 0;
  padding: 16px 8px;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.ai-chat__confirm {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.7;
}

.ai-chat__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  padding: 12px 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.ai-chat__welcome {
  margin: 0 0 14px;
  user-select: none;
}

.ai-chat__slogan {
  margin: 0 0 20px;
  color: var(--text-subtle);
  font-size: 13px;
  letter-spacing: 0.14em;
  text-align: center;
  user-select: none;
}

.ai-chat__user {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-self: flex-end;
  max-width: 88%;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--solid-bg);
  color: var(--solid-text);
  font-size: 12.5px;
  line-height: 1.6;
}

.ai-chat__user-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-chat__user-images {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.ai-chat__user-image {
  display: block;
  max-width: 140px;
  max-height: 140px;
  border-radius: 6px;
  background: var(--surface);
  object-fit: cover;
}

.ai-chat__answer {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ai-chat__process {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.ai-chat__process-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ai-chat__process-head:hover {
  background: var(--surface-hover);
}

.ai-chat__process-head:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ai-chat__process-icon {
  flex-shrink: 0;
}

.ai-chat__process-title {
  flex-shrink: 0;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
}

.ai-chat__process-meta {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__process-chevron {
  flex-shrink: 0;
  color: var(--text-subtle);
  transition: transform 150ms ease;
}

.ai-chat__process-chevron.is-collapsed {
  transform: rotate(-90deg);
}

.ai-chat__process-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 480px;
  padding: 8px;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--surface-muted);
}

/* 列表项禁止被 flex 压缩，避免工具卡片在受限高度下被挤成细条 */
.ai-chat__process-body > * {
  flex-shrink: 0;
}

.ai-chat__caret {
  display: inline-block;
  width: 6px;
  height: 13px;
  margin-top: 2px;
  border-radius: 1px;
  background: var(--text-muted);
  animation: ai-chat-caret 1s steps(1) infinite;
}

@keyframes ai-chat-caret {
  50% {
    opacity: 0;
  }
}

.ai-chat__error {
  margin: 0;
  padding: 6px 9px;
  border-radius: 4px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 11.5px;
  line-height: 1.6;
}

.ai-chat__typing {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-subtle);
  font-size: 12px;
}

.ai-chat__spin {
  animation: ai-chat-spin 900ms linear infinite;
}

@keyframes ai-chat-spin {
  to {
    transform: rotate(360deg);
  }
}

.ai-chat__foot {
  flex-shrink: 0;
  padding: 8px 10px 10px;
}

/* 默认输入与输出区域限制最大宽度并居中，顶栏可切换为全宽延展 */
.ai-chat:not(.is-wide-content) .ai-chat__body {
  padding-right: max(16px, calc((100% - 760px) / 2));
  padding-left: max(16px, calc((100% - 760px) / 2));
}

.ai-chat:not(.is-wide-content) .ai-chat__foot {
  padding-right: max(10px, calc((100% - 760px) / 2));
  padding-left: max(10px, calc((100% - 760px) / 2));
}

/* 新对话空状态下标题与输入框整体垂直居中 */
.ai-chat.is-composer-centered .ai-chat__body {
  display: none;
}

.ai-chat.is-composer-centered .ai-chat__foot {
  margin-top: auto;
  margin-bottom: auto;
  transform: translateY(-70px);
}

/* 新对话空状态下输入框默认高度增加 40px */
.ai-chat.is-composer-centered .ai-chat__input {
  min-height: 80px;
}

.ai-chat__composer {
  position: relative;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg);
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease;
}

/* 输入框顶部拖拽手柄：上下拖动调整输入框高度 */
.ai-chat__input-resize {
  position: absolute;
  top: -4px;
  right: 0;
  left: 0;
  z-index: 2;
  height: 8px;
  cursor: row-resize;
  touch-action: none;
}

.ai-chat__input-resize::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 50%;
  width: 28px;
  height: 2px;
  margin-left: -14px;
  border-radius: 1px;
  background: transparent;
  transition: background-color 150ms ease;
}

.ai-chat__input-resize:hover::after,
.ai-chat__input-resize:active::after {
  background: var(--border-strong);
}

.ai-chat__composer:focus-within {
  border-color: var(--border-strong);
}

.ai-chat__composer.is-dragging {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.ai-chat__file {
  display: none;
}

.ai-chat__attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 10px 0;
}

.ai-chat__attachment {
  position: relative;
  width: 56px;
  height: 56px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.ai-chat__attachment img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ai-chat__attachment-remove {
  position: absolute;
  top: 2px;
  right: 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  cursor: pointer;
}

.ai-chat__attachment-remove:hover:not(:disabled) {
  background: rgba(0, 0, 0, 0.75);
}

.ai-chat__attachment-remove:disabled {
  opacity: 0.4;
  cursor: default;
}

.ai-chat__input {
  display: block;
  width: 100%;
  box-sizing: border-box;
  min-height: 40px;
  padding: 6px 10px 2px;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.6;
  outline: none;
  resize: none;
}

.ai-chat__input::placeholder {
  color: var(--text-subtle);
}

.ai-chat__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 8px 8px;
}

.ai-chat__tools {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
}

.ai-chat__tool-btn {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-chat__tool-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.ai-chat__tool-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

/* 工具栏下拉框：沿用 UiSelect，但压缩成无边框的紧凑样式 */
.ai-chat__composer :deep(.ai-chat__tool-select.ui-select) {
  flex-shrink: 0;
  min-width: 0;
}

.ai-chat__composer :deep(.ai-chat__tool-select .ui-select__trigger) {
  display: flex;
  align-items: center;
  gap: 4px;
  width: auto;
  height: 24px;
  padding: 0 6px;
  border-color: transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--text-muted);
  font-size: 11.5px;
  /* 不能用 line-height: 1，否则 g / p 等带下伸部的字符会被裁掉 */
  line-height: normal;
}

.ai-chat__composer :deep(.ai-chat__tool-select .ui-select__icon) {
  width: 12px;
  height: 12px;
  color: inherit;
}

.ai-chat__composer :deep(.ai-chat__tool-select .ui-select__label) {
  display: block;
  line-height: normal;
  overflow: visible;
}

.ai-chat__composer :deep(.ai-chat__tool-select .ui-select__trigger:hover:not(:disabled)) {
  border-color: transparent;
  background: var(--surface-hover);
  color: var(--text);
}

.ai-chat__composer :deep(.ai-chat__tool-select .ui-select__trigger:focus-visible) {
  border-color: transparent;
  background: var(--surface-hover);
}

.ai-chat__composer :deep(.ai-chat__tool-select .ui-select__chevron) {
  display: block;
  flex-shrink: 0;
  width: 11px;
  height: 11px;
  /* 首行中文字形视觉重心偏低，箭头下移 2px 与文字居中对齐 */
  margin-top: 2px;
}

.ai-chat__composer :deep(.ai-chat__tool-select.is-model .ui-select__label) {
  max-width: 110px;
}

/* 工具栏下拉菜单同样收紧尺寸，与触发器保持一致的紧凑风格 */
:global(.ai-chat__tool-menu) {
  padding: 3px;
}

:global(.ai-chat__tool-menu .ui-select__option) {
  gap: 6px;
  padding: 4px 6px;
  font-size: 12px;
}

:global(.ai-chat__tool-menu .ui-select__option-main) {
  gap: 6px;
}

:global(.ai-chat__tool-menu .ui-select__icon) {
  width: 12px;
  height: 12px;
  color: inherit;
}

.ai-chat__send {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: var(--accent);
  color: #fff;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    opacity 150ms ease;
}

.ai-chat__send:hover:not(:disabled) {
  background: var(--accent-hover);
}

.ai-chat__send:disabled {
  background: var(--surface-active);
  color: var(--text-disabled);
  cursor: default;
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__spin,
  .ai-chat__caret,
  .ai-chat__sessions-panel {
    animation: none;
  }

  .ai-chat__sessions-splitter::after,
  .ai-chat__process-chevron {
    transition: none;
  }

  .ai-chat__process-head {
    transition: none;
  }

  .ai-chat__composer,
  .ai-chat__input-resize::after,
  .ai-chat__tool-btn,
  .ai-chat__send {
    transition: none;
  }
}
</style>
