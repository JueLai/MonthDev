<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowUp,
  AtSign,
  Bot,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  Copy,
  Download,
  FileText,
  FoldHorizontal,
  Folder,
  FolderOpen,
  History,
  ListTree,
  LoaderCircle,
  MessageCircleQuestionMark,
  MessageSquare,
  Minimize2,
  NotebookPen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  TextQuote,
  TextSelect,
  Trash2,
  Undo2,
  UnfoldHorizontal,
  X,
  Zap,
} from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiContextMenu from '../ui/UiContextMenu.vue'
import { SEPARATOR, type UiMenuEntry } from '../ui/contextMenu'
import UiDialog from '../ui/UiDialog.vue'
import UiImagePreview from '../ui/UiImagePreview.vue'
import UiSelect from '../ui/UiSelect.vue'
import AiChatBlockItem from './AiChatBlock.vue'
import AiBrandWordmark from './AiBrandWordmark.vue'
import AiMessageBar from './AiMessageBar.vue'
import AiModelDialog from './AiModelDialog.vue'
import AiChatPet from './AiChatPet.vue'
import AiChatQuestionPanel from './AiChatQuestionPanel.vue'
import AiChatSettingsDialog from './AiChatSettingsDialog.vue'
import AiChatSkillManagerDialog from './AiChatSkillManagerDialog.vue'
import FileTypeIcon from '../editor/FileTypeIcon.vue'
import { getErrorMessage } from '../../api/client'
import { getAiChatSession, previewAiChatRewind, setAiTurnApprovalMode } from '../../api/aiChat'
import type {
  AiChatCommand,
  AiChatReference,
  AiChatRewindPreview,
  AiChatScope,
  AiChatSession,
  AiChatSkill,
  AiChatSkillRef,
  AiModelConfig,
} from '../../api/aiChat'
import type { AiChatBlock, AiChatContextTotals, AiChatMessage } from '../../stores/aiChat'
import { useAiChatStore, useApiTestAiChatStore, useDocsAiChatStore } from '../../stores/aiChat'
import { useEditorStore } from '../../stores/editor'
import {
  CHAT_FONT_SIZE_DEFAULT as FONT_SIZE_DEFAULT,
  CHAT_FONT_SIZE_MAX as FONT_SIZE_MAX,
  CHAT_FONT_SIZE_MIN as FONT_SIZE_MIN,
  clampChatFontSize,
  useIdePrefsStore,
} from '../../stores/idePrefs'
import { useSkillPrefsStore } from '../../stores/skillPrefs'
import { useToastStore } from '../../stores/toast'
import { CONTROL_PANEL_PATH, type FileNode } from '../../types/editor'
import { buildSessionMarkdown, sessionExportFileName } from '../../utils/aiChatExport'
import { collapseHeight, collapseWidth } from '../../utils/collapse'
import { vStickBottom } from '../../utils/stickBottom'
import { useImageAttachments } from '../../utils/imageAttachments'
import { useChatDraft, type ChatDraftSnapshot } from '../../utils/chatDraft'

interface EditorSelection {
  path: string
  startLine: number
  endLine: number
  content: string
}

const props = withDefaults(
  defineProps<{
    projectId: string
    expanded?: boolean
    scratchOpen?: boolean
    /** 归属：文档页传 docs（四月）、接口测试页传 apitest（八月），各自用专属 store */
    scope?: AiChatScope
  }>(),
  {
    expanded: false,
    scratchOpen: false,
    scope: 'code',
  },
)
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'expand'): void
  (e: 'restore'): void
  (e: 'toggle-scratch'): void
  (e: 'open-file', path: string): void
  (e: 'open-diff', payload: { path: string; original: string; modified: string }): void
  (e: 'open-terminal', sessionId: string): void
  /** 接口测试页：一轮回答结束后通知页面重新读集合（Agent 可能改了集合或请求） */
  (e: 'apitest-sync'): void
}>()

const store =
  props.scope === 'docs'
    ? useDocsAiChatStore()
    : props.scope === 'apitest'
      ? useApiTestAiChatStore()
      : useAiChatStore()
const editorStore = useEditorStore()
const toast = useToastStore()
/** 面板标题：文档页绑定「四月（文档）」，接口测试页绑定「八月（测试）」 */
const agentName = props.scope === 'docs' ? '四月' : props.scope === 'apitest' ? '八月' : 'July'

const draft = ref('')
const scroller = ref<HTMLElement | null>(null)
const modelDialog = ref(false)
const settingsDialog = ref(false)
const composer = ref<HTMLFormElement | null>(null)
/** 面板根节点，用于判断快捷键是不是在对话面板里按的 */
const panelRoot = ref<HTMLElement | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)
const brandRef = ref<InstanceType<typeof AiBrandWordmark> | null>(null)

/** 双击图片放大的预览地址，为空时预览关闭 */
const previewSrc = ref('')
const previewVisible = computed({
  get: () => Boolean(previewSrc.value),
  set: (value: boolean) => {
    if (!value) previewSrc.value = ''
  },
})

function openImagePreview(src: string) {
  if (src) previewSrc.value = src
}

/** 面板 UI 偏好键：按归属区分，代码页用原键，文档页 / 接口测试页各自一套 */
function prefKey(name: string): string {
  return props.scope === 'code' ? name : `${name}.${props.scope}`
}

/** 输入框默认高度，拖拽调高时作为最小高度 */
const MIN_INPUT_HEIGHT = 40
const INPUT_HEIGHT_KEY = prefKey('monthdev.ai.inputHeight')
const INPUT_MAXED_KEY = prefKey('monthdev.ai.inputHeightMaxed')

/** 读取上次拖拽保存的输入框高度，非法值回退默认高度 */
function readInputHeight() {
  try {
    const value = Number(localStorage.getItem(INPUT_HEIGHT_KEY))
    if (Number.isFinite(value) && value >= MIN_INPUT_HEIGHT) {
      return Math.min(
        Math.round(value),
        Math.max(MIN_INPUT_HEIGHT, Math.round(window.innerHeight / 2)),
      )
    }
  } catch {
    // 本地存储不可用时使用默认高度
  }
  return MIN_INPUT_HEIGHT
}

function readInputMaxed() {
  try {
    return localStorage.getItem(INPUT_MAXED_KEY) === '1'
  } catch {
    return false
  }
}

const inputHeight = ref(readInputHeight())
/** 输入框是否处于拖拽最大高度，用于视口变化时重新计算高度 */
const inputMaxed = ref(readInputMaxed())
const inputChrome = ref(0)

function maxInputHeight() {
  return Math.max(MIN_INPUT_HEIGHT, Math.round(window.innerHeight / 2) - inputChrome.value)
}

function persistInputHeight() {
  try {
    localStorage.setItem(INPUT_HEIGHT_KEY, String(inputHeight.value))
    localStorage.setItem(INPUT_MAXED_KEY, inputMaxed.value ? '1' : '0')
  } catch {
    // 本地存储不可用时忽略
  }
}

/** 挂载后量出工具栏等固定占用高度，并把恢复的高度限制在当前页面允许范围内 */
function syncInputHeight() {
  const box = composer.value
  const textarea = input.value
  if (!box || !textarea) return
  inputChrome.value = Math.max(0, box.offsetHeight - textarea.offsetHeight)
  inputHeight.value = inputMaxed.value
    ? maxInputHeight()
    : Math.min(maxInputHeight(), Math.max(MIN_INPUT_HEIGHT, inputHeight.value))
}

const CONTENT_WIDE_KEY = prefKey('monthdev.ai.contentWide')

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

/** 输入框高度拖拽中的清理函数，组件卸载时需要调用以移除全局事件监听 */
let stopInputResize: (() => void) | null = null

function startInputResize(event: PointerEvent) {
  if (event.button !== 0) return
  const box = composer.value
  const textarea = input.value
  if (!box || !textarea) return

  stopInputResize?.()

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
    stopInputResize = null
    persistInputHeight()
  }

  stopInputResize = stopResize
  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stopResize)
}

const MIN_WIDTH = 300
/** 分栏模式下左侧保留的最小宽度，继续拖宽则切换为仅显示对话面板 */
const MIN_LEFT_WIDTH = 520
const WIDTH_KEY = prefKey('monthdev.ai.width')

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

/** 距离「切到全宽（vibe）模式」的引导区：进入后左侧探出预告动画，松手才切全宽 */
const SNAP_DISTANCE = 48
/**
 * 引导进度：0 = 没进引导区，1 = 已到/越过全宽边界。
 * 宽度不再一下跳到边界，而是继续跟着指针走，进度只用来驱动左侧探出的引导动画。
 */
const snapProgress = ref(0)
const snapReady = computed(() => snapProgress.value > 0)

function setSnapProgress(value: number) {
  snapProgress.value = Math.min(1, Math.max(0, value))
}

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
  inputHeight.value = inputMaxed.value
    ? maxInputHeight()
    : Math.min(maxInputHeight(), Math.max(MIN_INPUT_HEIGHT, inputHeight.value))
}

function persistWidth() {
  try {
    localStorage.setItem(WIDTH_KEY, String(width.value))
  } catch {
    // 本地存储不可用时忽略
  }
}

/** 面板宽度拖拽中的清理函数，组件卸载时需要调用以移除全局事件监听 */
let stopPanelResize: (() => void) | null = null

function startResize(event: PointerEvent) {
  if (event.button !== 0 || props.expanded) return

  stopPanelResize?.()

  const startX = event.clientX
  const startWidth = width.value
  document.body.classList.add('is-resizing')

  function handleMove(moveEvent: PointerEvent) {
    const next = startWidth + startX - moveEvent.clientX
    // 拖到最小宽度以下时自动收起面板
    if (next < MIN_WIDTH) {
      snapProgress.value = 0
      stopResize()
      emit('close')
      return
    }
    // 宽度始终跟着指针走，不做瞬间吸附；靠近全宽边界时左侧探出引导动画，
    // 越过边界后宽度停在极限位置，等松手再切全宽
    const limit = splitLimit()
    setWidth(Math.min(next, limit))
    setSnapProgress(1 - (limit - next) / SNAP_DISTANCE)
  }

  function stopResize() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stopResize)
    document.body.classList.remove('is-resizing')
    stopPanelResize = null
    persistWidth()
    if (snapReady.value) {
      snapProgress.value = 0
      emit('expand')
    }
  }

  stopPanelResize = stopResize
  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stopResize)
}

/** 键盘往左越过边界时的提示计时，避免“按一下面板直接跳走” */
let snapTimer: number | undefined

function clearSnapTimer() {
  if (snapTimer === undefined) return
  window.clearTimeout(snapTimer)
  snapTimer = undefined
}

function handleResizeKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return

  event.preventDefault()
  clearSnapTimer()
  const next = width.value + (event.key === 'ArrowLeft' ? 16 : -16)
  if (next > splitLimit()) {
    // 先亮出引导动画（宽度按步长走，不一下跳到边界），短暂停留后切全宽
    setSnapProgress(1)
    setWidth(splitLimit())
    snapTimer = window.setTimeout(() => {
      snapTimer = undefined
      snapProgress.value = 0
      emit('expand')
    }, 400)
    return
  }
  snapProgress.value = 0
  if (next < MIN_WIDTH) {
    emit('close')
    return
  }
  setWidth(next)
  persistWidth()
}

const SESSIONS_WIDTH_KEY = prefKey('monthdev.ai.sessionsWidth')
const SESSIONS_OPEN_KEY = prefKey('monthdev.ai.sessionsOpen')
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

/** 会话列表宽度拖拽中的清理函数，组件卸载时需要调用以移除全局事件监听 */
let stopSessionsResize: (() => void) | null = null

function startSessionsResize(event: PointerEvent) {
  if (event.button !== 0) return

  stopSessionsResize?.()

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
    stopSessionsResize = null
    persistSessionsWidth()
  }

  stopSessionsResize = stopResize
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
const activeSession = computed(
  () => sessions.value.find((session) => session.id === activeSessionId.value) ?? null,
)
const busy = computed(() => store.isBusy(props.projectId))

/** 指定会话是否正在回答（运行中的会话可能不在前台，会话列表要能标出来） */
function sessionBusy(session: AiChatSession) {
  return store.isSessionBusy(session.id)
}

/**
 * 消息是否真的在流式输出：只有当前会话确实有回答在跑才算运行中。
 * 中断（后端重启、连接断开、热更新）后遗留的运行标记按已完成处理，
 * 否则复制、重试这些操作会一直不可用。
 */
function isStreaming(message: AiChatMessage) {
  return message.streaming && busy.value
}

/** 最后一轮助手回答的 ID：只有它才有重试按钮（重试会截断其后的对话） */
const lastAssistantId = computed(() => {
  for (let index = messages.value.length - 1; index >= 0; index -= 1) {
    const item = messages.value[index]
    if (item?.role === 'assistant') return item.id
  }
  return ''
})
/** 当前等待用户回答的交互问题（同一时间只有一个） */
const pendingQuestion = computed(() => {
  for (const message of messages.value) {
    for (const block of message.blocks) {
      if (block.type === 'tool' && block.question?.state === 'pending') return block.question
    }
  }
  return null
})

/** 当前等待用户审批的工具块（同一时间只有一个） */
const pendingApproval = computed(() => {
  for (const message of messages.value) {
    for (const block of message.blocks) {
      if (block.type === 'tool' && block.approval?.state === 'pending') return block.approval
    }
  }
  return null
})

/** 等待状态：审批 > 回答 > 模型运行中；跟着最后一条消息显示，不会和卡片脱节 */
const waitingState = computed<'approval' | 'question' | 'running' | null>(() => {
  if (pendingApproval.value) return 'approval'
  if (pendingQuestion.value) return 'question'
  if (busy.value) return 'running'
  return null
})

const waitingText = computed(() => {
  if (waitingState.value === 'approval') return '等待你的审批'
  if (waitingState.value === 'question') return '等待你的回答'
  return currentMode.value === 'agent' ? 'Agent 正在处理…' : '正在回答…'
})

/** 点状态条定位到待审批的工具块，并闪烁一次提醒 */
function revealPendingApproval() {
  const el = scroller.value?.querySelector<HTMLElement>('.ai-chat__tool.is-awaiting-approval')
  if (!el) return
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
  if (reduce) return
  el.animate(
    [
      { boxShadow: '0 0 0 0 var(--accent-line)' },
      { boxShadow: '0 0 0 5px var(--accent-line)' },
      { boxShadow: '0 0 0 0 var(--accent-line)' },
    ],
    { duration: 800, iterations: 2 },
  )
}

/** 桌宠用：最后一轮助手消息的最后一个内容块类型，用来区分“思考”和“干活” */
const petLastBlock = computed<'text' | 'think' | 'tool' | 'compaction' | null>(() => {
  for (let index = messages.value.length - 1; index >= 0; index -= 1) {
    const message = messages.value[index]
    if (message?.role !== 'assistant') continue
    return message.blocks[message.blocks.length - 1]?.type ?? null
  }
  return null
})

/** 提交问答弹窗产出的回答 */
async function submitPendingQuestion(answers: string[][]) {
  const question = pendingQuestion.value
  if (!question) return
  try {
    await store.answerQuestion(props.projectId, question.id, answers)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

/** 新对话空状态下输入框垂直居中显示 */
const composerCentered = computed(() => messages.value.length === 0)

// ------------------------------------------------------------ 对话区字号缩放
/* 字号现在存 IDE 界面偏好（localStorage 立即生效 + 后端双写），设置→界面 里也能改 */
const CHAT_FONT_SIZE_PREF = 'chatFontSize'
const idePrefs = useIdePrefsStore()
const chatFontSize = computed(() => idePrefs.prefs[CHAT_FONT_SIZE_PREF])
/** 消息区按比例缩放，代码块、工具块一起跟着变 */
const chatFontScale = computed(() => chatFontSize.value / FONT_SIZE_DEFAULT)

function applyFontSize(next: number, notify = true): void {
  const clamped = clampChatFontSize(next)
  if (clamped === chatFontSize.value) return
  idePrefs.setPref(CHAT_FONT_SIZE_PREF, clamped)
  if (notify) toast.info(`对话字号 ${clamped}px`)
}

/** Ctrl + / - / 0 缩放对话区字号，只在对话面板内响应，不影响编辑器与终端 */
function handleFontKeydown(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return
  const active = document.activeElement as HTMLElement | null
  if (!active || !panelRoot.value?.contains(active)) return
  if (event.key === '=' || event.key === '+') applyFontSize(chatFontSize.value + 1)
  else if (event.key === '-' || event.key === '_') applyFontSize(chatFontSize.value - 1)
  else if (event.key === '0') applyFontSize(FONT_SIZE_DEFAULT)
  else return
  event.preventDefault()
}

const panelStyle = computed(() => ({
  ...(props.expanded ? {} : { width: `${width.value}px` }),
  '--ai-chat-font-scale': String(chatFontScale.value),
  /* 引导动画的拖动进度（0~1），驱动左侧预告条的宽度与透明度 */
  '--ai-chat-snap': String(snapProgress.value),
}))
const currentMode = computed(() => store.mode(props.projectId))
const currentApproval = computed(() => store.approvalMode(props.projectId))

const modelOptions = computed(() => [
  // 停用的连接不出现在模型选择器中
  ...store.models
    .filter((item) => item.enabled !== false)
    .map((item) => ({ label: item.name, value: item.id, icon: Sparkles })),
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
  set: (value: string) => void applyApprovalMode(value as 'auto' | 'ask'),
})

/** 审批方式：本地立即生效；运行中还要告知后端，让本轮后续的工具调用按新方式走 */
async function applyApprovalMode(value: 'auto' | 'ask') {
  const previous = currentApproval.value
  store.setApprovalMode(props.projectId, value)
  const sessionId = activeSessionId.value
  if (!busy.value || !sessionId) return
  try {
    await setAiTurnApprovalMode(sessionId, value)
    toast.info(
      value === 'auto'
        ? '已切为自动审批，本轮后续操作不再逐条询问'
        : '已切为手动审批，本轮后续需要审批的操作会再次询问'
    )
  } catch (error) {
    store.setApprovalMode(props.projectId, previous)
    toast.error(getErrorMessage(error))
  }
}

const modeValue = computed({
  get: () => currentMode.value,
  set: (value: string) => {
    store.setMode(props.projectId, value as 'agent' | 'chat')
    // 模式决定的是本轮请求怎么发，已发出的这一轮改不了，下一轮才生效
    if (busy.value) toast.info('对话模式已切换，下一轮对话生效')
  },
})


const {
  attachments,
  dragging,
  handleFileChange,
  removeAttachment,
  handlePaste,
  handleDragOver,
  handleDragLeave,
  handleDrop,
} = useImageAttachments()
const fileInput = ref<HTMLInputElement | null>(null)

// 运行途中也允许发送：此时不是直接发出，而是排进消息队列，等上一轮结束后自动发出
const canSend = computed(
  () =>
    Boolean(draft.value.trim()) ||
    attachments.value.length > 0 ||
    references.value.length > 0 ||
    Boolean(selectedSkill.value),
)

// ------------------------------------------------------------ 消息队列（运行途中排队发送）

/** 排队等待发送的一条消息：结构与直接发送时一致 */
interface QueuedMessage {
  id: string
  text: string
  images: string[]
  references: AiChatReference[]
  skill: AiChatSkill | null
  /** 发送失败后的重试次数（后端会话刚停止、还没释放时会短时间重试） */
  retries?: number
  /** 强制发送：打断当前回答后优先发出这一条，不等它排到队头 */
  force?: boolean
}

const queue = ref<QueuedMessage[]>([])
/** 正在修改的排队消息 id；非空时提交会更新这一条，而不是发送或再排队 */
const editingQueueId = ref('')

let queueSeq = 0
function queueUid() {
  queueSeq += 1
  return `queue-${Date.now()}-${queueSeq}`
}

const inputPlaceholder = computed(() => {
  if (dragging.value) return '松开以上传图片'
  if (editingQueueId.value) return '修改排队的消息，回车保存'
  if (busy.value) return '当前还在回答，发送的消息会先排队'
  return '@引用上下文，/使用技能'
})

/** 队列行主文字：没有正文时退回到技能 / 引用 / 图片的说明 */
function queuePreview(item: QueuedMessage): string {
  const text = item.text.trim()
  if (text) return text
  if (item.skill) return `/${item.skill.slash}`
  if (item.references.length) return `引用 ${item.references.length} 个文件`
  if (item.images.length) return `${item.images.length} 张图片`
  return '（空消息）'
}

/** 队列行的附加信息：有正文时才补充技能 / 引用 / 图片数量 */
function queueMeta(item: QueuedMessage): string {
  if (!item.text.trim()) return ''
  const parts: string[] = []
  if (item.skill) parts.push(`/${item.skill.slash}`)
  if (item.references.length) parts.push(`${item.references.length} 个引用`)
  if (item.images.length) parts.push(`${item.images.length} 张图片`)
  return parts.join(' · ')
}

/** 修改排队消息：把它回填到输入框，提交时更新队列里的那一条 */
function editQueued(item: QueuedMessage) {
  editingMessage.value = null
  editingQueueId.value = item.id
  draft.value = item.text
  references.value = item.references.map((ref) => ({ ...ref }))
  selectedSkill.value = item.skill
  attachments.value = [...item.images]
  closeMention()
  closeSlash()
  void nextTick(() => {
    const el = input.value
    if (!el) return
    el.focus()
    const caret = draft.value.length
    el.setSelectionRange(caret, caret)
  })
}

function cancelQueueEdit() {
  editingQueueId.value = ''
  void chatDraft.clear()
}

function removeQueued(id: string) {
  queue.value = queue.value.filter((item) => item.id !== id)
  if (editingQueueId.value === id) cancelQueueEdit()
}

/**
 * 强制发送：立即打断正在跑的回答，并让这一条排队消息插队发出。
 * 打断后后端要一小会儿才释放会话（409 正在回复中），sendQueued 的失败重试会接着跑。
 */
function forceSendQueued(item: QueuedMessage) {
  queue.value = [
    { ...item, force: true, retries: 0 },
    ...queue.value.filter((entry) => entry.id !== item.id),
  ]
  if (editingQueueId.value === item.id) editingQueueId.value = ''
  if (busy.value) {
    store.stop(props.projectId)
    toast.info('已打断当前回答，正在发送这条排队消息')
  }
  void flushQueue()
}

/** 队列驱动：同一时间只允许一个 flush 循环，避免上一条还没真正发出去就把后面的也发了 */
let flushing = false
/** 队列代号：切会话/换项目清空队列时递增，在途的循环据此放弃后续发送 */
let queueEpoch = 0
/** 一条排队消息因「会话正在回复中」等原因没发出去时的重试上限与间隔 */
const QUEUE_MAX_RETRIES = 12
const QUEUE_RETRY_DELAY = 600

function queueDelay(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

/** 把一条排队消息真正发出去；返回 false 表示这一轮没发成功（需要重试） */
async function sendQueued(item: QueuedMessage): Promise<boolean> {
  const assistantId = await store.send(
    props.projectId,
    item.text,
    [...item.images],
    item.references.map((ref) => ({ ...ref })),
    { skill: item.skill ?? undefined, activeFile: currentActiveFile() },
  )
  // 本地就忙，或者内容为空：根本没有开出一轮
  if (!assistantId) return false
  const message = store.messages(props.projectId).find((entry) => entry.id === assistantId)
  // 消息被会话重载顶掉了：后端根本没收到这一轮（例如上一轮刚停止、后端还没释放会话）
  if (!message) return false
  // 后端明确回报「该会话正在回复中」：等一会儿再重试
  if (message.error && message.error.includes('正在回复中')) return false
  return true
}

/**
 * 依次把队列里的消息发出去：每发一条都要等这一轮真正结束（store.send 结束于这一轮收尾）
 * 才会发下一条；发不出去就放回队首稍后重试。
 */
async function flushQueue() {
  if (flushing) return
  flushing = true
  const epoch = queueEpoch
  try {
    while (queue.value.length) {
      // 还有回答在跑（可能是用户自己发的）：等这一轮结束的 watch 再触发
      if (busy.value) return
      // 强制发送的排在队尾也要先发；否则按顺序取队头
      const forcedIndex = queue.value.findIndex((entry) => entry.force)
      const pick = forcedIndex >= 0 ? forcedIndex : 0
      const next = queue.value[pick]
      if (!next) return
      queue.value = queue.value.filter((_, index) => index !== pick)
      // 若这条正在被修改，自动发出后退出修改态（输入框内容不动，避免披掉用户正在敲的字）
      if (editingQueueId.value === next.id) editingQueueId.value = ''
      void scrollToBottom()
      const sent = await sendQueued(next)
      // 期间切了会话 / 换了项目：队列已清空，不再继续
      if (epoch !== queueEpoch) return
      if (sent) continue
      const retries = (next.retries ?? 0) + 1
      if (retries > QUEUE_MAX_RETRIES) {
        queue.value = [next, ...queue.value]
        toast.error('排队消息发送失败，已保留在队列中')
        return
      }
      // 放回队首，稍后重试；避免把后面的消息一并往外泼
      queue.value = [{ ...next, retries }, ...queue.value]
      await queueDelay(QUEUE_RETRY_DELAY)
      if (epoch !== queueEpoch) return
    }
  } finally {
    flushing = false
  }
}

/** 切换会话 / 换项目时清空队列：排队消息只对当时那个会话有意义 */
function clearQueue(notify = true) {
  // 即使队列已空也要递增代号：可能有一条正在发送中，要让它后面的不再自动发出
  queueEpoch += 1
  if (!queue.value.length) return
  queue.value = []
  if (editingQueueId.value) cancelQueueEdit()
  if (notify) toast.info('已清空排队消息')
}

watch(busy, (running) => {
  if (!running) void flushQueue()
})

// ------------------------------------------------------------ 技能与内置指令（/ 命令）

const skills = computed(() => store.projectSkills(props.projectId))
const commands = computed(() => store.commands)
const selectedSkill = ref<AiChatSkill | null>(null)

/**
 * 内置指令的执行器（宿主自己做的固定动作，不请求模型、不进提示词）。
 *
 * id 的注册表在后端 `Backend/src/services/commands/builtin.ts`，新增一条指令要两边都登记；
 * 未实现（或当前前端版本还没跟上）的 id 会在执行时提示。
 */
const COMMAND_RUNNERS: Record<string, () => void | Promise<void>> = {
  compact_context: handleCompactContext,
  reload_files: reloadOpenFiles,
  new_session: startNewChat,
}

/** 执行一条内置指令 */
async function runCommand(command: AiChatCommand) {
  const run = COMMAND_RUNNERS[command.id]
  if (!run) {
    toast.error(`当前版本不支持内置指令：/${command.slash}`)
    return
  }
  try {
    await run()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}
const slashOpen = ref(false)
const slashQuery = ref('')
const slashIndex = ref(0)
const slashList = ref<HTMLElement | null>(null)
/** 空查询时只摆常用技能，点「全部技能」或输了关键词再展开全部 */
const slashExpanded = ref(false)
const skillManagerVisible = ref(false)
/** 技能的隐藏 / 仅手敲 / 置顶偏好（双写 app_settings） */
const skillPrefs = useSkillPrefsStore()
let slashStart = -1

/** 斜杠菜单的一行：内置指令 / 技能 / 「展开全部技能」 / 「管理技能」 */
interface CommandSlashRow {
  kind: 'command'
  key: string
  name: string
  description: string
  slash: string
  rank: number
  command: AiChatCommand
}
interface SkillSlashRow {
  kind: 'skill'
  key: string
  name: string
  description: string
  slash: string
  rank: number
  pinned: boolean
  skill: AiChatSkill
}
interface MoreSlashRow {
  kind: 'more'
  key: string
  hidden: number
}
interface ManageSlashRow {
  kind: 'manage'
  key: string
}
type SlashTailRow = MoreSlashRow | ManageSlashRow
type SlashRow = CommandSlashRow | SkillSlashRow | SlashTailRow

/** 折掉分隔符：/adddir 能命中 /add-dir */
function foldSlash(value: string): string {
  return value.toLowerCase().replace(/[\s_\-/.]+/g, '')
}

/** 各词首字母：compact-context → cc */
function slashInitials(value: string): string {
  const words = value.toLowerCase().split(/[\s_\-/.]+/).filter(Boolean)
  return foldSlash(words.map((word) => word[0] ?? '').join(''))
}

/** 子序列匹配：cct → compact-context */
function isSubsequence(needle: string, haystack: string): boolean {
  let cursor = 0
  for (const char of haystack) {
    if (char === needle[cursor]) cursor += 1
    if (cursor >= needle.length) return true
  }
  return needle.length === 0
}

/**
 * 斜杠菜单的匹配等级，越小越靠前；null = 不匹配。
 * 0 斜杠前缀 · 1 名称前缀 · 2 词首 · 3 子序列 · 4 说明里包含。
 */
function slashMatchRank(
  query: string,
  slash: string,
  name: string,
  description: string,
): number | null {
  if (!query) return 0
  const raw = query.toLowerCase()
  const folded = foldSlash(raw)
  if (!folded) return 0
  if (foldSlash(slash).startsWith(folded)) return 0
  if (foldSlash(name).startsWith(folded)) return 1
  if (slashInitials(slash).startsWith(folded) || slashInitials(name).startsWith(folded)) return 2
  if (isSubsequence(folded, foldSlash(slash)) || isSubsequence(folded, foldSlash(name))) return 3
  if (name.toLowerCase().includes(raw) || description.toLowerCase().includes(raw)) return 4
  return null
}

/** 斜杠菜单里最近用过的技能（本地记录，最多 6 条）：空查询时只摆常用的 */
const RECENT_SKILLS_KEY = 'monthdev.ai.slash-recent.v1'
const RECENT_SKILL_LIMIT = 6
const recentSkillIds = ref<string[]>(readRecentSkills())

function readRecentSkills(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SKILLS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean) : []
  } catch {
    return []
  }
}

function rememberSkill(id: string) {
  const next = [id, ...recentSkillIds.value.filter((item) => item !== id)].slice(
    0,
    RECENT_SKILL_LIMIT,
  )
  if (next.join('|') === recentSkillIds.value.join('|')) return
  recentSkillIds.value = next
  try {
    localStorage.setItem(RECENT_SKILLS_KEY, JSON.stringify(next))
  } catch {
    // 写不进去只影响「常用」排序，忽略
  }
}

/** 菜单里能看到的技能：排除「仅手敲」与「隐藏」，隐藏的连手敲也不执行 */
const usableSkills = computed(() => skills.value.filter((skill) => skill.user_invocable !== false))

function skillState(skill: AiChatSkill): 'on' | 'typed' | 'off' {
  return skillPrefs.stateOf(skill.id)
}

/** 内置指令（菜单上半部分） */
const slashCommandRows = computed<CommandSlashRow[]>(() => {
  const query = slashQuery.value.trim().toLowerCase()
  return commands.value
    .map((command) => ({
      command,
      rank: slashMatchRank(query, command.slash, command.name, command.description),
    }))
    .filter(
      (item): item is { command: AiChatCommand; rank: number } => item.rank !== null,
    )
    .sort((left, right) => left.rank - right.rank)
    .map(({ command, rank }) => ({
      kind: 'command' as const,
      key: `command:${command.id}`,
      name: command.name,
      description: command.description,
      slash: command.slash,
      rank,
      command,
    }))
})

/** 空查询时的技能降级：置顶 + 最近用过的，其余收起来（输一个字或点「全部技能」再摆出来） */
const slashSkillRows = computed<SkillSlashRow[]>(() => {
  const query = slashQuery.value.trim().toLowerCase()
  const matched = usableSkills.value
    .filter((skill) => skillState(skill) !== 'off')
    .map((skill) => ({
      skill,
      rank: slashMatchRank(query, skill.slash, skill.name, skill.description),
    }))
    .filter(
      (item): item is { skill: AiChatSkill; rank: number } => item.rank !== null,
    )

  const pinned = slashExpanded.value ? [] : [...skillPrefs.prefs.pinned]
  const keep =
    query || slashExpanded.value
      ? () => true
      : (skill: AiChatSkill) =>
          pinned.includes(skill.id) ||
          (skillState(skill) !== 'typed' && recentSkillIds.value.includes(skill.id))

  const visible = matched.filter((item) => keep(item.skill))
  // 空查询：置顶在前（按置顶顺序），其后按最近使用顺序
  const ordered = query || slashExpanded.value
    ? [...visible].sort((left, right) => left.rank - right.rank)
    : [...visible].sort((left, right) => {
        const leftPin = pinned.indexOf(left.skill.id)
        const rightPin = pinned.indexOf(right.skill.id)
        if (leftPin !== -1 || rightPin !== -1) {
          if (leftPin === -1) return 1
          if (rightPin === -1) return -1
          return leftPin - rightPin
        }
        return (
          recentSkillIds.value.indexOf(left.skill.id) -
          recentSkillIds.value.indexOf(right.skill.id)
        )
      })

  return ordered.map(({ skill, rank }) => ({
    kind: 'skill' as const,
    key: `skill:${skill.id}`,
    name: skill.name,
    description: skill.description,
    slash: skill.slash,
    rank,
    pinned: skillPrefs.isPinned(skill.id),
    skill,
  }))
})

/** 还有多少个技能被收起（空查询且未展开时） */
const slashHiddenSkillCount = computed(() => {
  if (slashQuery.value.trim() || slashExpanded.value) return 0
  const shown = new Set(slashSkillRows.value.map((row) => row.key))
  return usableSkills.value.filter(
    (skill) => skillState(skill) !== 'off' && skillState(skill) !== 'typed' && !shown.has(`skill:${skill.id}`),
  ).length
})

/** 菜单最下面的两行：展开全部技能 / 管理技能 */
const slashTailRows = computed<SlashTailRow[]>(() => {
  const rows: SlashTailRow[] = []
  if (slashHiddenSkillCount.value > 0) {
    rows.push({ kind: 'more', key: 'more', hidden: slashHiddenSkillCount.value })
  }
  if (usableSkills.value.length) rows.push({ kind: 'manage', key: 'manage' })
  return rows
})

/** 键盘导航用的连续列表：指令在前，技能在中，展开/管理在最后 */
const slashRows = computed<SlashRow[]>(() => [
  ...slashCommandRows.value,
  ...slashSkillRows.value,
  ...slashTailRows.value,
])

/**
 * 默认高亮：只有输入是某个指令/技能的「前缀」时才选第一行，避免输错一半回车就跑了别的命令；
 * 空查询时不高亮，回车就是原样提交。
 */
function defaultSlashIndex(): number {
  if (!slashQuery.value.trim()) return -1
  const index = slashRows.value.findIndex(
    (row) => (row.kind === 'command' || row.kind === 'skill') && row.rank <= 1,
  )
  return index
}

watch(slashRows, (rows) => {
  if (slashIndex.value >= rows.length) slashIndex.value = rows.length ? rows.length - 1 : -1
})

watch(slashQuery, () => {
  // 查询变了：高亮回到第一个前缀命中的行（没命中就不高亮）
  slashExpanded.value = false
  slashIndex.value = defaultSlashIndex()
})

function closeSlash() {
  slashOpen.value = false
  slashQuery.value = ''
  slashIndex.value = 0
  slashExpanded.value = false
  slashStart = -1
}

/** 把输入里的 `/xxx` 触发片段去掉，保留其余文字（光标回到原位） */
function stripSlashFragment() {
  const el = input.value
  if (!el || slashStart < 0) return
  const start = slashStart
  const pos = el.selectionStart ?? draft.value.length
  draft.value = draft.value.slice(0, start) + draft.value.slice(pos)
  void nextTick(() => {
    const caret = Math.min(start, draft.value.length)
    el.focus()
    el.setSelectionRange(caret, caret)
  })
}

function activateSlashSkill(skill: AiChatSkill) {
  selectedSkill.value = skill
  rememberSkill(skill.id)
  stripSlashFragment()
  closeSlash()
}

/** 菜单选中一行：内置指令直接执行（不进输入框、不请求模型），技能则选中待发送 */
function activateSlashRow(row: SlashRow) {
  if (row.kind === 'skill') {
    activateSlashSkill(row.skill)
    return
  }
  if (row.kind === 'more') {
    // 展开全部技能：高亮落到第一个技能行，接着用上下键选
    slashExpanded.value = true
    void nextTick(() => {
      slashIndex.value = slashCommandRows.value.length
      scrollSlashActive()
    })
    return
  }
  if (row.kind === 'manage') {
    stripSlashFragment()
    closeSlash()
    skillManagerVisible.value = true
    return
  }
  stripSlashFragment()
  closeSlash()
  void runCommand(row.command)
}

function selectSlashRow() {
  const row = slashRows.value[slashIndex.value]
  if (row) activateSlashRow(row)
}

function moveSlash(delta: number) {
  const total = slashRows.value.length
  if (!total) return
  // -1 = 当前没有高亮（输入还没命中任何前缀）：按下去从第一行（向上键从最后一行）开始
  if (slashIndex.value < 0) {
    slashIndex.value = delta > 0 ? 0 : total - 1
  } else {
    slashIndex.value = (slashIndex.value + delta + total) % total
  }
  scrollSlashActive()
}

/** 键盘上下移动时把选中的行滚进可视区（内置指令与技能共用一个列表） */
function scrollSlashActive() {
  void nextTick(() => {
    slashList.value
      ?.querySelector<HTMLElement>('.ai-chat__mention-item.is-active')
      ?.scrollIntoView({ block: 'nearest' })
  })
}

function handleInputBlur() {
  closeMention()
  closeSlash()
}

// ------------------------------------------------------------ 文件与代码选区引用

const references = ref<AiChatReference[]>([])

// ------------------------------------------------------------ 输入框草稿持久化

/** 技能以引用形式存进草稿，恢复时再按 id 映射回技能列表 */
function draftSkillRef(): AiChatSkillRef | null {
  const skill = selectedSkill.value
  if (!skill) return null
  return { id: skill.id, name: skill.name, ...(skill.slash ? { slash: skill.slash } : {}) }
}

function applyDraftSnapshot(snapshot: ChatDraftSnapshot) {
  draft.value = snapshot.content
  references.value = snapshot.references.map((item) => ({ ...item }))
  attachments.value = [...snapshot.images]
  const skillId = snapshot.skill?.id ?? ''
  selectedSkill.value = skillId
    ? (skills.value.find((item) => item.id === skillId) ?? null)
    : null
}

/**
 * 草稿按会话存取：刷新页面、切换会话后恢复文本、引用、技能与图片；
 * 发送与取消编辑时删除服务端草稿。未落库的新对话用空串会话 ID，单独存一份。
 */
const chatDraft = useChatDraft({
  projectId: () => props.projectId,
  scope: () => props.scope,
  sessionKey: () => activeSessionId.value,
  watchSource: () => [draft.value, references.value, selectedSkill.value, attachments.value],
  read: () => ({
    content: draft.value,
    references: references.value,
    skill: draftSkillRef(),
    images: attachments.value,
  }),
  write: applyDraftSnapshot,
})

const mentionOpen = ref(false)
const mentionQuery = ref('')
const mentionIndex = ref(0)
const mentionList = ref<HTMLElement | null>(null)
/** 引用选择器独立的目录展开状态，与左侧文件树隔离，打开时默认全部折叠 */
const mentionExpandedPaths = ref<Set<string>>(new Set())
let mentionStart = -1

function baseName(path: string) {
  const index = path.lastIndexOf('/')
  return index === -1 ? path : path.slice(index + 1)
}

interface MentionRow {
  node: FileNode
  depth: number
  expanded: boolean
}

/** 按关键词过滤目录树，保留命中文件的父级目录结构 */
function filterFileTree(nodes: FileNode[], query: string): FileNode[] {
  const result: FileNode[] = []
  for (const node of nodes) {
    if (node.type === 'file') {
      if (node.path.toLowerCase().includes(query)) result.push(node)
      continue
    }
    const children = node.children ? filterFileTree(node.children, query) : []
    if (children.length) result.push({ ...node, children })
  }
  return result
}

/** @ 引用候选的文件树：文档页用项目文档树（不带来源前缀），代码页用项目文件树 */
const referenceTree = computed<FileNode[]>(() =>
  props.scope === 'docs' ? editorStore.docsAgentTree : editorStore.tree,
)

/** 引用文件候选：跟随目录树层级渲染，搜索时自动展开命中目录 */
const mentionRows = computed<MentionRow[]>(() => {
  const query = mentionQuery.value.trim().toLowerCase()
  const nodes = query ? filterFileTree(referenceTree.value, query) : referenceTree.value
  const rows: MentionRow[] = []
  function walk(list: FileNode[], depth: number) {
    for (const node of list) {
      const expanded =
        node.type === 'directory' &&
        (Boolean(query) || mentionExpandedPaths.value.has(node.path))
      rows.push({ node, depth, expanded })
      if (expanded && node.children) walk(node.children, depth + 1)
    }
  }
  walk(nodes, 0)
  return rows
})

watch(mentionRows, (rows) => {
  if (mentionIndex.value >= rows.length) {
    mentionIndex.value = Math.max(0, rows.length - 1)
  }
})

function referenceLabel(ref: AiChatReference) {
  if (ref.type === 'selection') {
    const from = ref.start_line ?? 0
    const to = ref.end_line ?? from
    return `${baseName(ref.path)}:${from}-${to}`
  }
  return ref.path
}

function referenceTitle(ref: AiChatReference) {
  if (ref.type === 'selection') {
    return `${ref.path}（第 ${ref.start_line ?? 0}-${ref.end_line ?? ref.start_line ?? 0} 行）`
  }
  return `引用文件：${ref.path}`
}

function addFileReference(path: string): boolean {
  if (references.value.some((ref) => ref.type === 'file' && ref.path === path)) return false
  references.value = [...references.value, { type: 'file', path }]
  return true
}

/** 从文件树或编辑器右键菜单把文件加入对话引用 */
function referenceFile(path: string, notify = true) {
  const value = path.trim()
  if (!value) return false
  const added = addFileReference(value)
  if (notify) {
    if (added) toast.success('已添加到对话引用')
    else toast.info('该文件已在引用列表中')
  }
  void nextTick(() => input.value?.focus())
  return added
}

/** 将编辑器选中的代码加入引用列表，供发送对话时携带 */
function quoteSelection(selection: EditorSelection | null) {
  if (!selection || !selection.content) return
  const exists = references.value.some(
    (ref) =>
      ref.type === 'selection' &&
      ref.path === selection.path &&
      ref.start_line === selection.startLine &&
      ref.end_line === selection.endLine &&
      ref.content === selection.content,
  )
  if (!exists) {
    references.value = [
      ...references.value,
      {
        type: 'selection',
        path: selection.path,
        start_line: selection.startLine,
        end_line: selection.endLine,
        content: selection.content.slice(0, 20_000),
      },
    ]
  }
  void nextTick(() => input.value?.focus())
}

defineExpose({ quoteSelection, referenceFile })

function removeReference(index: number) {
  references.value = references.value.filter((_, itemIndex) => itemIndex !== index)
}

function closeMention() {
  mentionOpen.value = false
  mentionQuery.value = ''
  mentionIndex.value = 0
  mentionExpandedPaths.value = new Set()
  mentionStart = -1
}

function updateMention() {
  const el = input.value
  if (!el) return
  const pos = el.selectionStart ?? draft.value.length
  const before = draft.value.slice(0, pos)
  const match = /(?:^|[^\w@])@([^\s@]*)$/.exec(before)
  if (match) {
    mentionStart = pos - match[1].length - 1
    mentionQuery.value = match[1]
    mentionIndex.value = 0
    mentionOpen.value = true
    closeSlash()
    return
  }
  if (mentionOpen.value) closeMention()

  const slashMatch = /(?:^|\s)\/([^\s/]*)$/.exec(before)
  if (slashMatch) {
    const wasOpen = slashOpen.value
    slashStart = pos - slashMatch[1].length - 1
    slashQuery.value = slashMatch[1]
    // 空查询（刚敲下 /）时不高亮任何一行，回车原样提交；输到前缀命中才默认选第一行
    slashIndex.value = defaultSlashIndex()
    slashOpen.value = true
    // 打开菜单时刷新技能列表，确保刚创建的技能立即可用
    if (!wasOpen) void store.loadSkills(props.projectId).catch(() => undefined)
    return
  }
  if (slashOpen.value) closeSlash()
}

function scrollMentionActive() {
  void nextTick(() => {
    mentionList.value
      ?.querySelector<HTMLElement>('.ai-chat__mention-item.is-active')
      ?.scrollIntoView({ block: 'nearest' })
  })
}

function moveMention(delta: number) {
  const total = mentionRows.value.length
  if (!total) return
  mentionIndex.value = (mentionIndex.value + delta + total) % total
  scrollMentionActive()
}

function insertMentionFile(path: string) {
  addFileReference(path)
  const el = input.value
  if (el && mentionStart >= 0) {
    const pos = el.selectionStart ?? draft.value.length
    draft.value = draft.value.slice(0, mentionStart) + draft.value.slice(pos)
    void nextTick(() => {
      const caret = mentionStart
      el.focus()
      el.setSelectionRange(caret, caret)
    })
  }
  closeMention()
}

function toggleMentionDirectory(path: string) {
  // 搜索状态下目录强制展开以展示命中路径，不响应折叠
  if (mentionQuery.value.trim()) return
  const next = new Set(mentionExpandedPaths.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  mentionExpandedPaths.value = next
}

function activateMentionRow(row: MentionRow) {
  if (row.node.type === 'directory') {
    toggleMentionDirectory(row.node.path)
    return
  }
  insertMentionFile(row.node.path)
}

function selectMention() {
  const row = mentionRows.value[mentionIndex.value]
  if (row) activateMentionRow(row)
}

function openFilePicker() {
  const el = input.value
  if (!el) return
  const pos = el.selectionStart ?? draft.value.length
  const end = el.selectionEnd ?? pos
  const prefix = draft.value.slice(0, pos)
  const insert = prefix && !/\s$/.test(prefix) ? ' @' : '@'
  draft.value = prefix + insert + draft.value.slice(end)
  void nextTick(() => {
    el.focus()
    const caret = pos + insert.length
    el.setSelectionRange(caret, caret)
    updateMention()
  })
}

/** 距离底部多少像素内仍视作“停在底部”，用于流式输出的自动跟随 */
const STICK_BOTTOM_THRESHOLD = 48

/** 是否停在底部：用户上翻后不再自动跟随，避免打断阅读 */
const stickBottom = ref(true)

function handleScroll() {
  const el = scroller.value
  if (!el) return
  stickBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_BOTTOM_THRESHOLD
}

/** 滚动到底部；force 为 false 时仅在用户本就位于底部附近时跟随 */
async function scrollToBottom(force = true) {
  await nextTick()
  const el = scroller.value
  if (!el) return
  if (!force && !stickBottom.value) return
  el.scrollTop = el.scrollHeight
  stickBottom.value = true
}

function pickImages() {
  fileInput.value?.click()
}


// ------------------------------------------------------------ 用户消息操作（复制 / 修改 / 回退）

const editingMessage = ref<{ id: string; serverId?: string } | null>(null)
const rewindTarget = ref<AiChatMessage | null>(null)
const rewindPreview = ref<AiChatRewindPreview | null>(null)
const rewindPreviewLoading = ref(false)
const rewindRestoreCode = ref(true)
const rewinding = ref(false)

async function copyUserMessage(message: AiChatMessage) {
  const text = message.text.trim()
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
  toast.success('已复制消息内容')
}

// ------------------------------------------------------------ 消息区右键菜单（复制 / 引用到输入框）

/** 选区不是响应式的，所以右键时就把落点消息与选中的文本当场记下来 */
const messageMenu = ref<{ x: number; y: number; messageId: string; selection: string } | null>(null)

const menuMessage = computed<AiChatMessage | undefined>(() =>
  messageMenu.value ? messages.value.find((item) => item.id === messageMenu.value?.messageId) : undefined,
)

/** 整段文本：用户消息取原文，助手消息取正文块（没有正文块时退回 message.text） */
function messagePlainText(message: AiChatMessage): string {
  if (message.role === 'user') return message.text.trim()
  const body = message.blocks
    .map((block) => (block.type === 'text' ? block.text.trim() : ''))
    .filter(Boolean)
    .join('\n\n')
  return (body || message.text).trim()
}

/** 右键落在消息正文上才接管；空白处不弹菜单（原生菜单由全局拦截抑制） */
function openMessageMenu(event: MouseEvent) {
  const holder = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-msg-id]')
  const messageId = holder?.dataset.msgId
  if (!messageId) return
  event.preventDefault()
  messageMenu.value = {
    x: event.clientX,
    y: event.clientY,
    messageId,
    selection: window.getSelection()?.toString() ?? '',
  }
}

const messageMenuItems = computed<UiMenuEntry[]>(() => {
  const message = menuMessage.value
  return [
    {
      key: 'copy-selection',
      label: '复制选中',
      icon: Copy,
      disabled: !messageMenu.value?.selection.trim(),
    },
    {
      key: 'copy-all',
      label: '复制整段',
      icon: Copy,
      disabled: !message || !messagePlainText(message),
    },
    SEPARATOR,
    {
      key: 'quote',
      label: '引用到输入框',
      icon: TextQuote,
      disabled: !message,
    },
  ]
})

/** 写入剪贴板（并提示）；非安全上下文退回 textarea 方案 */
async function copyText(text: string, okMessage: string) {
  const content = text.trim()
  if (!content) return
  try {
    await navigator.clipboard.writeText(content)
  } catch {
    const area = document.createElement('textarea')
    area.value = content
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
  toast.success(okMessage)
}

/** 「引用到输入框」：把选中内容（没选中就整段）接到草稿末尾，光标跟到末尾 */
function quoteToDraft(text: string) {
  const content = text.trim()
  if (!content) return
  const base = draft.value
  draft.value = base ? `${base.replace(/\n+$/, '')}\n${content}` : content
  void nextTick(() => {
    const el = input.value
    if (!el) return
    el.focus()
    const end = draft.value.length
    el.setSelectionRange(end, end)
  })
}

function handleMessageMenu(key: string) {
  const state = messageMenu.value
  const message = menuMessage.value
  if (!state || !message) return
  const picked = state.selection.trim()
  const whole = messagePlainText(message)
  if (key === 'copy-selection') void copyText(picked, '已复制选中内容')
  else if (key === 'copy-all') void copyText(whole, '已复制整段内容')
  else if (key === 'quote') quoteToDraft(picked || whole)
}

function editUserMessage(message: AiChatMessage) {
  if (busy.value) return
  editingQueueId.value = ''
  editingMessage.value = {
    id: message.id,
    ...(message.serverId ? { serverId: message.serverId } : {}),
  }
  draft.value = message.text
  references.value = message.references.map((ref) => ({ ...ref }))
  selectedSkill.value = message.skill
    ? (skills.value.find((item) => item.id === message.skill?.id) ?? null)
    : null
  attachments.value = message.images.filter((src) => src.startsWith('data:image/'))
  closeMention()
  closeSlash()
  void nextTick(() => {
    const el = input.value
    if (!el) return
    el.focus()
    const caret = draft.value.length
    el.setSelectionRange(caret, caret)
  })
}

function cancelEdit() {
  editingMessage.value = null
  void chatDraft.clear()
}

async function openRewind(message: AiChatMessage) {
  if (busy.value) return
  rewindTarget.value = message
  rewindPreview.value = null
  rewindRestoreCode.value = true
  const sessionId = store.activeSessionId(props.projectId)
  const serverId = message.serverId ?? ''
  if (!sessionId || !serverId) return
  rewindPreviewLoading.value = true
  try {
    rewindPreview.value = await previewAiChatRewind(sessionId, serverId)
  } catch (error) {
    toast.error(getErrorMessage(error))
    rewindTarget.value = null
  } finally {
    rewindPreviewLoading.value = false
  }
}

function handleRewindVisible(visible: boolean) {
  if (!visible && !rewinding.value) rewindTarget.value = null
}

async function confirmRewind() {
  const target = rewindTarget.value
  if (!target || rewinding.value) return
  rewinding.value = true
  try {
    const result = await store.rewind(props.projectId, target.id, rewindRestoreCode.value)
    rewindTarget.value = null
    if (!result) return
    if (result.failed_files.length) {
      toast.error(
        `${result.failed_files.length} 个文件恢复失败：${result.failed_files[0]?.path ?? ''}`,
      )
    } else {
      const parts = [`已删除 ${result.removed_messages} 条消息`]
      if (result.restored_files.length) parts.push(`恢复 ${result.restored_files.length} 个文件`)
      toast.success(parts.join('，'))
    }
    await reloadChangedFiles(result.restored_files)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    rewinding.value = false
  }
}

/** 回退后重读被恢复的文件：文档页刷新文档内容与文档树，代码页重读已打开的标签 */
async function reloadChangedFiles(paths: string[]) {
  if (props.scope === 'docs') await editorStore.reloadDocsFiles(paths)
  else await editorStore.reloadFiles(paths)
}

/** 内置动作 reload_files：重读磁盘上的文件并刷新文件树，跳过有未保存改动的标签 */
async function reloadOpenFiles() {
  if (props.scope === 'docs') {
    const target = editorStore.docsActivePath
    await editorStore.reloadDocsFiles(target ? [target] : [])
    toast.success('已重读当前文档并刷新文档树')
    return
  }
  const opened = editorStore.tabs.filter((tab) => !tab.fixed)
  const dirty = opened.filter((tab) => tab.dirty).length
  await editorStore.reloadFiles(opened.filter((tab) => !tab.dirty).map((tab) => tab.path))
  toast.success(
    dirty > 0 ? `已重载文件与文件树，跳过 ${dirty} 个未保存的标签` : '已重载文件与文件树',
  )
}

/** 当前打开的文件（作为技能上下文传给后端）；接口测试页与控制面板取不到文件 */
function currentActiveFile(): string {
  const activePath =
    props.scope === 'apitest'
      ? ''
      : (props.scope === 'docs' ? editorStore.docsActivePath : editorStore.activePath) || ''
  return activePath && activePath !== CONTROL_PANEL_PATH ? activePath : ''
}

function submit() {
  if (!canSend.value) return
  let text = draft.value
  let skill = selectedSkill.value
  if (!skill && text.trim()) {
    const match = /^\s*\/([A-Za-z0-9_-]+)(?:\s+|$)/.exec(text)
    if (match) {
      const word = (match[1] ?? '').toLowerCase()
      // 内置指令优先：直接执行、不请求模型；/slash 之后剩下的文字留在输入框
      const command = commands.value.find((item) => item.slash.toLowerCase() === word)
      if (command) {
        // 内置指令是即时动作，不排队；运行途中就先把文字留在输入框里
        if (busy.value) {
          toast.info('当前回答还在进行，内置指令等这一轮结束后再执行')
          return
        }
        draft.value = text.slice(match[0].length).trim()
        selectedSkill.value = null
        editingMessage.value = null
        closeMention()
        closeSlash()
        void runCommand(command)
        return
      }
      const found = skills.value.find(
        (item) =>
          // 手敲 /slash 也不能调用 user-invocable: false 或被隐藏的技能
          item.user_invocable !== false &&
          skillPrefs.stateOf(item.id) !== 'off' &&
          item.slash.toLowerCase() === word,
      )
      if (found) {
        skill = found
        text = text.slice(match[0].length)
      }
    }
  }
  const images = [...attachments.value]
  const refs = [...references.value]

  // 正在修改排队消息：只更新队列里的那一条，不发送也不再排队
  const queueEditId = editingQueueId.value
  if (queueEditId) {
    queue.value = queue.value.map((item) =>
      item.id === queueEditId
        ? { ...item, text, images, references: refs, skill: skill ?? null }
        : item,
    )
    editingQueueId.value = ''
    void chatDraft.clear()
    closeMention()
    closeSlash()
    return
  }

  // 运行途中：先排队，上一轮结束后自动发出
  if (busy.value) {
    queue.value = [
      ...queue.value,
      { id: queueUid(), text, images, references: refs, skill: skill ?? null },
    ]
    void chatDraft.clear()
    editingMessage.value = null
    closeMention()
    closeSlash()
    toast.info('已加入队列，上一轮结束后自动发送')
    return
  }

  const activeFile = currentActiveFile()
  const edit = editingMessage.value
    ? {
        localId: editingMessage.value.id,
        ...(editingMessage.value.serverId ? { serverId: editingMessage.value.serverId } : {}),
      }
    : undefined
  // 发送后清空输入框与草稿
  void chatDraft.clear()
  editingMessage.value = null
  closeMention()
  closeSlash()
  void store.send(props.projectId, text, images, refs, {
    skill: skill ?? undefined,
    activeFile,
    ...(edit ? { edit } : {}),
  })
  void scrollToBottom()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (slashOpen.value) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveSlash(1)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveSlash(-1)
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      // 只在真的有高亮行时吃下回车；没高亮（空查询或没命中前缀）就交回给 submit 原样提交
      if (slashIndex.value >= 0 && slashRows.value.length) {
        event.preventDefault()
        selectSlashRow()
        return
      }
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      closeSlash()
      return
    }
  }
  if (mentionOpen.value) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveMention(1)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveMention(-1)
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (mentionRows.value.length) {
        event.preventDefault()
        selectMention()
        return
      }
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      closeMention()
      return
    }
  }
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
  // 先把当前输入框内容落回当前会话，再清空回填新对话的草稿
  void chatDraft.flush()
  chatDraft.clearLocal()
  store.newChat(props.projectId)
  editingId.value = ''
  deleteTarget.value = null
  editingMessage.value = null
  rewindTarget.value = null
  clearQueue()
  closeMention()
  closeSlash()
  // 点击新对话后空态品牌动画重新播放一次（此前已在空态时组件不会重新挂载，需要主动触发）
  void nextTick(() => brandRef.value?.play())
}

async function selectSession(sessionId: string) {
  if (sessionId === activeSessionId.value) return
  try {
    // 先把当前输入框内容落回当前会话，再清空回填目标会话的草稿
    chatDraft.flush()
    chatDraft.clearLocal()
    await store.openSession(props.projectId, sessionId)
    editingId.value = ''
    editingMessage.value = null
    rewindTarget.value = null
    clearQueue()
    closeMention()
    closeSlash()
    void scrollToBottom()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function startRename(session: AiChatSession) {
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

async function togglePin(session: AiChatSession) {
  try {
    await store.setSessionPinned(props.projectId, session.id, !session.pinned)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

const exportingId = ref('')

async function exportSession(session: AiChatSession) {
  if (exportingId.value) return
  exportingId.value = session.id
  try {
    const detail = await getAiChatSession(session.id)
    const blob = new Blob([buildSessionMarkdown(detail)], {
      type: 'text/markdown;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = sessionExportFileName(session.title)
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast.success('会话已导出')
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    exportingId.value = ''
  }
}

function askDelete(session: AiChatSession) {
  // 正在回答的会话删掉会让后台那一轮无处落库，先等它结束
  if (sessionBusy(session)) return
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
    // 先把待保存的草稿落盘，避免删除会话后又把它的草稿存回去
    chatDraft.flush()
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
    // 技能列表就绪后再恢复草稿，恢复的草稿才能把选中的技能映射回来
    await Promise.all([
      store.loadSkills(projectId).catch(() => undefined),
      store.loadCommands().catch(() => undefined),
      store.loadSessions(projectId),
    ])
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
  chatDraft.load()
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

/** 执行过程展开状态：流式中默认展开、结束后默认折叠；点击后以手动选择为准 */
const processOverrides = ref<Map<string, boolean>>(new Map())

function hasPendingBlock(blocks: AiChatBlock[]): boolean {
  return blocks.some(
    (block) =>
      block.type === 'tool' &&
      (block.approval?.state === 'pending' || block.question?.state === 'pending'),
  )
}

function processExpanded(view: MessageView): boolean {
  // 待审批 / 待回答必须露出，便于直接操作
  if (hasPendingBlock(view.message.blocks)) return true
  const manual = processOverrides.value.get(view.message.id)
  if (manual !== undefined) return manual
  return isStreaming(view.message)
}

function toggleProcess(view: MessageView) {
  const next = new Map(processOverrides.value)
  next.set(view.message.id, !processExpanded(view))
  processOverrides.value = next
}

function processSummary(process: BlockEntry[]): string {
  const tools = process.filter((entry) => entry.block.type === 'tool').length
  return tools > 0 ? `${tools} 项操作` : '思考过程'
}

// 流式过程中每秒刷新一次，用于实时显示执行过程耗时
const now = ref(Date.now())
let elapsedTimer: number | undefined

watch(
  () => messages.value.some((message) => isStreaming(message)),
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
  window.removeEventListener('keydown', handleFontKeydown)
  // 正在拖拽时卸载组件，清理全局事件监听和拖拽状态类
  stopInputResize?.()
  stopPanelResize?.()
  stopSessionsResize?.()
  clearSnapTimer()
  snapProgress.value = 0
})

/** 本轮执行耗时：结束后取记录值，流式过程中按当前时间实时计算 */
function messageElapsed(message: AiChatMessage): number {
  if (message.durationMs !== undefined) return message.durationMs
  if (isStreaming(message) && message.startedAt) {
    return Math.max(0, now.value - message.startedAt)
  }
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

/** 每条消息对应的上下文统计：构成取截至该条消息最后一次模型调用的快照，输入输出为累计消耗 */
const contextTotals = computed(() => {
  const totals = new Map<string, AiChatContextTotals>()
  /** 历史摘要覆盖到的序号：不晚于它的消息，其上下文快照已被摘要取代 */
  const summarySeq = activeSession.value?.context_summary_seq ?? 0
  const summaryTokens = activeSession.value?.context_summary_tokens ?? 0
  let system = 0
  let tool = 0
  /** 当前上下文占用：最后一次模型调用的输入 token 数，不做跨轮跨步累加 */
  let context = 0
  let input = 0
  let output = 0
  for (const message of messages.value) {
    if (message.role === 'assistant') {
      const messageInput = message.inputTokens ?? 0
      input += messageInput
      output += message.outputTokens ?? 0
      const messageContext = message.contextTokens || messageInput
      if (messageContext > 0) {
        system = Math.min(message.contextSystemTokens ?? 0, messageContext)
        tool = Math.min(
          message.contextToolTokens ?? 0,
          Math.max(0, messageContext - system),
        )
        // 上下文已被压缩成摘要后，旧的输入 token 快照不再代表当前占用，按摘要重算
        const compacted =
          summaryTokens > 0 && message.seq !== undefined && message.seq <= summarySeq
        context = compacted ? system + tool + summaryTokens : messageContext
      }
    }
    totals.set(message.id, {
      system,
      tool,
      dialog: Math.max(0, context - system - tool),
      context,
      input,
      output,
      total: input + output,
    })
  }
  return totals
})

const compacting = ref(false)

function formatCompactTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`
  return String(value)
}

/** 手动压缩当前会话上下文：把较早的历史合并成摘要 */
async function handleCompactContext() {
  if (busy.value || compacting.value || !activeSession.value) return
  compacting.value = true
  try {
    const result = await store.compactSession(props.projectId)
    if (!result) return
    if (result.compacted) {
      toast.success(
        `上下文已压缩：${result.compacted_messages} 条历史，约 ${formatCompactTokens(result.tokens_before)} → ${formatCompactTokens(result.tokens_after)} tokens`,
      )
    } else {
      toast.info('当前没有可压缩的历史消息')
    }
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    compacting.value = false
  }
}

// 消息内容、工具状态或流式标记变化时跟随底部；用户上翻查阅时不再强制拉回
watch(
  [() => messages.value, busy],
  () => {
    void scrollToBottom(false)
  },
  { deep: true },
)

// 等待审批 / 回答挂在消息末尾，出现时强制滚到底，保证一定看得到
watch(waitingState, (state) => {
  if (state === 'approval' || state === 'question') void scrollToBottom()
})

/** 会写磁盘文件的工具：文档页 Agent（四月）写完这些工具后要立刻对齐文档内容 */
const DOC_WRITE_TOOLS = new Set(['write_file', 'apply_patch', 'delete_file'])

/** 已结束的写文件工具签名：任意一个变化就说明磁盘上的文档可能被改过了 */
const docWriteSignature = computed(() => {
  if (props.scope !== 'docs') return ''
  const parts: string[] = []
  for (const message of messages.value) {
    for (const block of message.blocks) {
      if (block.type !== 'tool' || !DOC_WRITE_TOOLS.has(block.tool)) continue
      if (block.state === 'running') continue
      parts.push(`${block.id}:${block.state}`)
    }
  }
  return parts.join('|')
})

let docsResyncTimer: number | undefined

/** 合并连续写入，避免一次批量改文档时反复重读 */
function scheduleDocsResync() {
  if (props.scope !== 'docs' || docsResyncTimer !== undefined) return
  docsResyncTimer = window.setTimeout(() => {
    docsResyncTimer = undefined
    void editorStore.resyncDocs()
  }, 200)
}

watch(docWriteSignature, () => scheduleDocsResync())
// 一轮回答结束时再对齐一次：兜住文档目录轮询的延迟与遗漏
watch(busy, (running, wasRunning) => {
  if (props.scope === 'docs' && !running && wasRunning) scheduleDocsResync()
  // 接口测试页：八月可能改了集合与请求，回答结束后让页面重新读盘
  if (props.scope === 'apitest' && !running && wasRunning) emit('apitest-sync')
})

watch(
  () => props.projectId,
  (projectId) => {
    // 先把上一个项目的输入框内容落盘，再清空回填新项目的草稿
    void chatDraft.flush()
    chatDraft.clearLocal()
    editingId.value = ''
    deleteTarget.value = null
    editingMessage.value = null
    rewindTarget.value = null
    clearQueue(false)
    closeMention()
    closeSlash()
    void loadProjectChats(projectId)
  },
)

onMounted(async () => {
  window.addEventListener('resize', handleViewportResize)
  window.addEventListener('keydown', handleFontKeydown)
  store.setPanelOpen(true)
  // 技能可见性偏好：本地先立即可用，再和后端对齐（全局一份，只同步一次）
  void skillPrefs.load()
  void nextTick(syncInputHeight)
  try {
    await store.loadModels()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
  await loadProjectChats(props.projectId)
  // 热更新后 store 已重建，把仍在服务端运行的回答重新接上（没有遗留连接时是空操作）
  void store.reconnectAfterHmr()
})

onBeforeUnmount(() => {
  if (docsResyncTimer !== undefined) {
    window.clearTimeout(docsResyncTimer)
    docsResyncTimer = undefined
  }
  store.setPanelOpen(false)
})
</script>

<template>
  <div class="ai-chat-shell" :class="{ 'is-expanded': expanded }">
    <aside
      ref="panelRoot"
      class="ai-chat"
      :class="{ 'is-wide-content': contentWide, 'is-composer-centered': composerCentered }"
      :style="panelStyle"
    >
      <div
        v-if="!expanded"
        class="ai-chat__splitter"
        :class="{ 'is-snap': snapReady }"
        role="separator"
        aria-orientation="vertical"
        :aria-valuemin="MIN_WIDTH"
        :aria-valuemax="maxWidth"
        :aria-valuenow="width"
        tabindex="0"
        @pointerdown.prevent="startResize"
        @keydown="handleResizeKey"
      />
      <!-- 一直渲染、由拖动进度淡入淡出：收回时也能平滑滑出，不会突然消失 -->
      <div v-if="!expanded" class="ai-chat__peek" aria-hidden="true">
        <span class="ai-chat__peek-pill">
          <ChevronsLeft :size="13" />
        </span>
      </div>
      <header class="ai-chat__head">
        <div class="ai-chat__top">
          <span class="ai-chat__badge">
            <Sparkles :size="13" />
          </span>
          <span class="ai-chat__name">{{ agentName }}</span>
          <button
            v-if="scope === 'code'"
            type="button"
            class="ai-chat__icon"
            :class="{ 'is-active': scratchOpen }"
            title="临时记事本"
            @click="emit('toggle-scratch')"
          >
            <NotebookPen :size="13" />
          </button>
          <button
            type="button"
            class="ai-chat__icon"
            title="新建对话"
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
            v-if="activeSession"
            type="button"
            class="ai-chat__icon"
            title="导出当前会话为 Markdown"
            :disabled="exportingId === activeSession.id"
            @click="exportSession(activeSession)"
          >
            <Download :size="13" />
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
            type="button"
            class="ai-chat__icon"
            title="AI 设置"
            @click="settingsDialog = true"
          >
            <SlidersHorizontal :size="13" />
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

      <div
        ref="scroller"
        class="ai-chat__body"
        @scroll.passive="handleScroll"
        @contextmenu="openMessageMenu"
      >
        <template v-for="view in messageViews" :key="view.message.id">
          <div
            v-if="view.message.role === 'user'"
            class="ai-chat__user-wrap"
            :data-msg-id="view.message.id"
          >
            <div v-if="view.message.images?.length" class="ai-chat__user-images">
              <img
                v-for="(src, imageIndex) in view.message.images"
                :key="imageIndex"
                class="ai-chat__user-image"
                :src="src"
                alt="上传的图片"
                title="双击放大预览"
                @dblclick="openImagePreview(src)"
              />
            </div>
            <div
              v-if="view.message.skill || view.message.references?.length || view.message.text"
              class="ai-chat__user"
            >
              <div class="ai-chat__user-content">
                <span
                  v-if="view.message.skill"
                  class="ai-chat__user-ref is-skill"
                  title="使用的技能"
                >
                  <Sparkles :size="10" />
                  {{ view.message.skill.name }}
                </span>
                <button
                  v-for="(ref, refIndex) in view.message.references"
                  :key="refIndex"
                  type="button"
                  class="ai-chat__user-ref"
                  :title="referenceTitle(ref)"
                  @click="emit('open-file', ref.path)"
                >
                  <TextSelect v-if="ref.type === 'selection'" :size="10" />
                  <FileText v-else :size="10" />
                  {{ referenceLabel(ref) }}
                </button>
                <span v-if="view.message.text" class="ai-chat__user-text">{{
                  view.message.text
                }}</span>
              </div>
            </div>
            <div class="ai-chat__user-actions">
              <button
                type="button"
                class="ai-chat__msg-action"
                title="复制"
                :disabled="!view.message.text"
                @click="copyUserMessage(view.message)"
              >
                <Copy :size="12" />
              </button>
              <button
                type="button"
                class="ai-chat__msg-action"
                title="修改并重新发送"
                :disabled="busy"
                @click="editUserMessage(view.message)"
              >
                <Pencil :size="12" />
              </button>
              <button
                type="button"
                class="ai-chat__msg-action"
                title="回退到这条消息之前，撤销相关对话与代码修改"
                :disabled="busy"
                @click="openRewind(view.message)"
              >
                <Undo2 :size="12" />
              </button>
            </div>
          </div>

          <div v-else class="ai-chat__answer" :data-msg-id="view.message.id">
            <div v-if="view.process.length" class="ai-chat__process">
              <button
                type="button"
                class="ai-chat__process-head"
                :aria-expanded="processExpanded(view)"
                @click="toggleProcess(view)"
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
                  v-if="isStreaming(view.message)"
                  :size="12"
                  class="ai-chat__spin"
                />
                <ChevronDown
                  :size="12"
                  class="ai-chat__process-chevron"
                  :class="{ 'is-collapsed': !processExpanded(view) }"
                />
              </button>
              <Transition v-bind="collapseHeight">
                <div v-if="processExpanded(view)" v-stick-bottom class="ai-chat__process-body">
                  <template
                    v-for="entry in view.process"
                    :key="entry.block.type === 'tool' ? entry.block.id : entry.index"
                  >
                    <AiChatBlockItem
                      :block="entry.block"
                      :streaming="
                        isStreaming(view.message) && entry.index === view.message.blocks.length - 1
                      "
                      @approve="decide"
                      @open-file="emit('open-file', $event)"
                      @open-diff="emit('open-diff', $event)"
                      @open-terminal="emit('open-terminal', $event)"
                      @preview-image="openImagePreview"
                    />
                  </template>
                </div>
              </Transition>
            </div>

            <template v-for="entry in view.answer" :key="entry.index">
              <AiChatBlockItem
                :block="entry.block"
                :streaming="
                  isStreaming(view.message) && entry.index === view.message.blocks.length - 1
                "
                @approve="decide"
                @open-file="emit('open-file', $event)"
                @open-diff="emit('open-diff', $event)"
                @open-terminal="emit('open-terminal', $event)"
                @preview-image="openImagePreview"
              />
            </template>

            <p v-if="view.message.error" class="ai-chat__error">{{ view.message.error }}</p>

            <AiMessageBar
              v-if="view.message.role === 'assistant' && !isStreaming(view.message)"
              :message="view.message"
              :model="messageModel(view.message)"
              :busy="busy"
              :compacting="compacting"
              :can-retry="view.message.id === lastAssistantId"
              :totals="contextTotals.get(view.message.id)"
              @retry="handleRetry(view.message.id)"
              @fork="handleFork(view.message.id)"
              @compact="handleCompactContext"
            />
          </div>
        </template>

        <!-- 处理中 / 等待审批提示：跟在最后一条消息（执行过程卡片）下面，随内容滚动 -->
        <div v-if="waitingState" class="ai-chat__waiting" :class="`is-${waitingState}`">
          <button
            v-if="waitingState === 'approval'"
            type="button"
            class="ai-chat__waiting-main"
            title="点击定位到待审批的工具"
            @click="revealPendingApproval"
          >
            <ShieldAlert :size="12" />
            <span>{{ waitingText }}</span>
            <span class="ai-chat__waiting-hint">点击定位</span>
          </button>
          <span v-else class="ai-chat__waiting-main">
            <MessageCircleQuestionMark v-if="waitingState === 'question'" :size="12" />
            <LoaderCircle v-else :size="12" class="ai-chat__spin" />
            <span>{{ waitingText }}</span>
          </span>
        </div>
      </div>

      <UiContextMenu
        :visible="Boolean(messageMenu)"
        :x="messageMenu?.x ?? 0"
        :y="messageMenu?.y ?? 0"
        :items="messageMenuItems"
        @select="handleMessageMenu"
        @close="messageMenu = null"
      />

      <footer class="ai-chat__foot">
        <AiBrandWordmark v-if="!messages.length" ref="brandRef" class="ai-chat__welcome" />
        <p v-if="!messages.length" class="ai-chat__slogan">相信自己，剩下交给时间</p>
        <!-- 消息队列：运行途中发的消息先排在这里，上一轮结束后自动发出；
             层级比输入框低，输入框的候选菜单弹出来时会盖在它上面 -->
        <div v-if="queue.length" class="ai-chat__queue" aria-label="消息队列">
          <div class="ai-chat__queue-head">
            <ListTree :size="12" />
            <span>排队中（{{ queue.length }}）</span>
            <span class="ai-chat__queue-hint">上一轮结束后自动发送</span>
          </div>
          <ul class="ai-chat__queue-list">
            <li
              v-for="item in queue"
              :key="item.id"
              class="ai-chat__queue-item"
              :class="{
                'is-editing': item.id === editingQueueId,
                'is-forced': item.force,
              }"
            >
              <div class="ai-chat__queue-main">
                <span class="ai-chat__queue-text">{{ queuePreview(item) }}</span>
                <span v-if="queueMeta(item)" class="ai-chat__queue-meta">
                  {{ queueMeta(item) }}
                </span>
              </div>
              <div class="ai-chat__queue-actions">
                <button
                  type="button"
                  class="ai-chat__queue-action"
                  title="强制发送：打断当前回答并立刻发送这条"
                  @click="forceSendQueued(item)"
                >
                  <Zap :size="12" />
                </button>
                <button
                  type="button"
                  class="ai-chat__queue-action"
                  title="修改这条排队消息"
                  @click="editQueued(item)"
                >
                  <Pencil :size="12" />
                </button>
                <button
                  type="button"
                  class="ai-chat__queue-action is-danger"
                  title="删除这条排队消息"
                  @click="removeQueued(item.id)"
                >
                  <X :size="12" />
                </button>
              </div>
            </li>
          </ul>
        </div>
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

          <AiChatQuestionPanel
            v-if="pendingQuestion"
            :question="pendingQuestion"
            @submit="submitPendingQuestion"
          />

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

          <div
            v-if="slashOpen"
            class="ai-chat__mention"
            role="listbox"
            aria-label="选择内置指令或技能"
          >
            <div ref="slashList" class="ai-chat__mention-list is-slash">
              <template v-if="slashCommandRows.length">
                <p class="ai-chat__mention-group">内置指令</p>
                <button
                  v-for="(row, index) in slashCommandRows"
                  :key="row.key"
                  type="button"
                  class="ai-chat__mention-item"
                  :class="{ 'is-active': index === slashIndex }"
                  role="option"
                  :aria-selected="index === slashIndex"
                  @mousedown.prevent="activateSlashRow(row)"
                  @mouseenter="slashIndex = index"
                >
                  <Zap :size="14" class="ai-chat__mention-icon" />
                  <span class="ai-chat__skill-main">
                    <span class="ai-chat__skill-name">{{ row.name }}</span>
                    <span class="ai-chat__skill-desc">{{ row.description }}</span>
                  </span>
                  <span class="ai-chat__skill-tag" title="由宿主直接执行，不请求模型">
                    指令
                  </span>
                  <span class="ai-chat__skill-slash">/{{ row.slash }}</span>
                </button>
              </template>
              <template v-if="slashSkillRows.length">
                <p class="ai-chat__mention-group">技能</p>
                <button
                  v-for="(row, index) in slashSkillRows"
                  :key="row.key"
                  type="button"
                  class="ai-chat__mention-item"
                  :class="{ 'is-active': slashCommandRows.length + index === slashIndex }"
                  role="option"
                  :aria-selected="slashCommandRows.length + index === slashIndex"
                  @mousedown.prevent="activateSlashRow(row)"
                  @mouseenter="slashIndex = slashCommandRows.length + index"
                >
                  <Sparkles :size="14" class="ai-chat__mention-icon" />
                  <span class="ai-chat__skill-main">
                    <span class="ai-chat__skill-name">{{ row.name }}</span>
                    <span class="ai-chat__skill-desc">{{ row.description }}</span>
                  </span>
                  <span class="ai-chat__skill-slash">/{{ row.slash }}</span>
                </button>
              </template>
              <template v-if="slashTailRows.length">
                <div class="ai-chat__mention-divider" />
                <button
                  v-for="(row, index) in slashTailRows"
                  :key="row.key"
                  type="button"
                  class="ai-chat__mention-item is-tail"
                  :class="{
                    'is-active':
                      slashCommandRows.length + slashSkillRows.length + index === slashIndex,
                  }"
                  role="option"
                  :aria-selected="
                    slashCommandRows.length + slashSkillRows.length + index === slashIndex
                  "
                  @mousedown.prevent="activateSlashRow(row)"
                  @mouseenter="
                    slashIndex = slashCommandRows.length + slashSkillRows.length + index
                  "
                >
                  <template v-if="row.kind === 'more'">
                    <ChevronDown :size="14" class="ai-chat__mention-icon" />
                    <span class="ai-chat__skill-main">
                      <span class="ai-chat__skill-name">全部技能</span>
                      <span class="ai-chat__skill-desc">还有 {{ row.hidden }} 个技能被收起</span>
                    </span>
                  </template>
                  <template v-else>
                    <SlidersHorizontal :size="14" class="ai-chat__mention-icon" />
                    <span class="ai-chat__skill-main">
                      <span class="ai-chat__skill-name">管理技能</span>
                      <span class="ai-chat__skill-desc">隐藏、仅手敲或置顶技能</span>
                    </span>
                  </template>
                </button>
              </template>
              <p v-if="!slashRows.length" class="ai-chat__mention-empty">
                没有匹配的内置指令或技能
              </p>
            </div>
          </div>

          <div v-if="mentionOpen" class="ai-chat__mention" role="listbox" aria-label="选择引用文件">
            <div ref="mentionList" class="ai-chat__mention-list">
              <button
                v-for="(row, index) in mentionRows"
                :key="row.node.path"
                type="button"
                class="ai-chat__mention-item"
                :class="{ 'is-active': index === mentionIndex }"
                :style="{ paddingLeft: `${7 + row.depth * 13}px` }"
                role="option"
                :aria-selected="index === mentionIndex"
                @mousedown.prevent="activateMentionRow(row)"
                @mouseenter="mentionIndex = index"
              >
                <template v-if="row.node.type === 'directory'">
                  <ChevronRight
                    :size="12"
                    class="ai-chat__mention-chevron"
                    :class="{ 'is-open': row.expanded }"
                  />
                  <FolderOpen v-if="row.expanded" :size="14" class="ai-chat__mention-icon" />
                  <Folder v-else :size="14" class="ai-chat__mention-icon" />
                </template>
                <template v-else>
                  <span class="ai-chat__mention-slot" aria-hidden="true" />
                  <FileTypeIcon :name="row.node.name" :size="14" />
                </template>
                <span class="ai-chat__mention-name">{{ row.node.name }}</span>
              </button>
              <p v-if="!mentionRows.length" class="ai-chat__mention-empty">
                项目中没有匹配的文件
              </p>
            </div>
          </div>

          <div v-if="editingQueueId" class="ai-chat__editing">
            <Pencil :size="11" />
            <span class="ai-chat__editing-text">正在修改排队消息，发送后更新队列里的那一条</span>
            <button
              type="button"
              class="ai-chat__ref-remove"
              title="取消修改"
              @click="cancelQueueEdit"
            >
              <X :size="10" />
            </button>
          </div>

          <div v-if="editingMessage" class="ai-chat__editing">
            <Pencil :size="11" />
            <span class="ai-chat__editing-text">正在修改之前的消息，发送后将替换其后的对话</span>
            <button
              type="button"
              class="ai-chat__ref-remove"
              title="取消修改"
              @click="cancelEdit"
            >
              <X :size="10" />
            </button>
          </div>

          <div v-if="selectedSkill || references.length" class="ai-chat__refs">
            <span
              v-if="selectedSkill"
              class="ai-chat__ref is-skill"
              :title="selectedSkill.description"
            >
              <Sparkles :size="11" />
              <span class="ai-chat__ref-label">{{ selectedSkill.name }}</span>
              <button
                type="button"
                class="ai-chat__ref-remove"
                title="移除技能"
                @click="selectedSkill = null"
              >
                <X :size="10" />
              </button>
            </span>
            <span
              v-for="(ref, index) in references"
              :key="`${ref.type}:${ref.path}:${ref.start_line ?? ''}:${ref.end_line ?? ''}`"
              class="ai-chat__ref"
              :title="referenceTitle(ref)"
            >
              <TextSelect v-if="ref.type === 'selection'" :size="11" />
              <FileText v-else :size="11" />
              <span class="ai-chat__ref-label">{{ referenceLabel(ref) }}</span>
              <button
                type="button"
                class="ai-chat__ref-remove"
                title="移除引用"
                @click="removeReference(index)"
              >
                <X :size="10" />
              </button>
            </span>
          </div>

          <div v-if="attachments.length" class="ai-chat__attachments">
            <div v-for="(src, index) in attachments" :key="index" class="ai-chat__attachment">
              <img
                :src="src"
                alt="待发送图片"
                title="双击放大预览"
                @dblclick="openImagePreview(src)"
              />
              <button
                type="button"
                class="ai-chat__attachment-remove"
                title="移除图片"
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
            :placeholder="inputPlaceholder"
            @keydown="handleKeydown"
            @input="updateMention"
            @click="updateMention"
            @blur="handleInputBlur"
          />

          <div class="ai-chat__toolbar">
            <div class="ai-chat__tools">
              <button
                type="button"
                class="ai-chat__tool-btn"
                title="上传图片（支持粘贴、拖拽）"
                @click="pickImages"
              >
                <Plus :size="16" />
              </button>
              <button
                type="button"
                class="ai-chat__tool-btn"
                title="引用文件（输入 @ 也可触发）"
                @mousedown.prevent
                @click="openFilePicker"
              >
                <AtSign :size="15" />
              </button>
              <UiSelect
                v-if="currentMode === 'agent'"
                v-model="approvalValue"
                class="ai-chat__tool-select"
                menu-class="ai-chat__tool-menu"
                :options="[...APPROVAL_OPTIONS]"
              />
              <UiSelect
                v-model="modeValue"
                class="ai-chat__tool-select"
                menu-class="ai-chat__tool-menu"
                :options="[...MODE_OPTIONS]"
              />
              <UiSelect
                v-model="modelValue"
                class="ai-chat__tool-select is-model"
                menu-class="ai-chat__tool-menu"
                :options="modelOptions"
                placeholder="默认模型"
              />
              <button
                type="button"
                class="ai-chat__tool-btn ai-chat__font-btn"
                title="缩小对话字号（Ctrl -）"
                :disabled="chatFontSize <= FONT_SIZE_MIN"
                @mousedown.prevent
                @click="applyFontSize(chatFontSize - 1)"
              >
                A-
              </button>
              <button
                type="button"
                class="ai-chat__tool-btn ai-chat__font-btn"
                title="放大对话字号（Ctrl +），Ctrl 0 恢复默认"
                :disabled="chatFontSize >= FONT_SIZE_MAX"
                @mousedown.prevent
                @click="applyFontSize(chatFontSize + 1)"
              >
                A+
              </button>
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
              type="submit"
              class="ai-chat__send"
              :title="busy ? '加入队列，上一轮结束后自动发送' : '发送'"
              :disabled="!canSend"
            >
              <ArrowUp :size="15" />
            </button>
          </div>

          <AiChatPet :busy="busy" :last-block="petLastBlock" />
        </form>
      </footer>

      <AiModelDialog v-model:visible="modelDialog" />
      <AiChatSettingsDialog v-model:visible="settingsDialog" :project-id="props.projectId" />
      <AiChatSkillManagerDialog v-model:visible="skillManagerVisible" :skills="usableSkills" />
      <UiImagePreview v-model:visible="previewVisible" :src="previewSrc" alt="图片预览" />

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

      <UiDialog
        :visible="Boolean(rewindTarget)"
        title="回退到这条消息之前"
        :icon="Undo2"
        :width="440"
        @update:visible="handleRewindVisible"
      >
        <p class="ai-chat__confirm">
          将删除这条消息及其后的所有对话<template v-if="rewindRestoreCode"
            >，并回退相关的代码修改</template
          >。此操作不可撤销。
        </p>
        <div v-if="rewindPreviewLoading" class="ai-chat__rewind-meta">正在统计影响范围…</div>
        <div v-else-if="rewindPreview" class="ai-chat__rewind-meta">
          删除 {{ rewindPreview.removed_messages }} 条消息
          <template v-if="rewindPreview.files.length">
            ，涉及 {{ rewindPreview.files.length }} 个文件
          </template>
        </div>
        <ul v-if="rewindRestoreCode && rewindPreview?.files.length" class="ai-chat__rewind-files">
          <li v-for="file in rewindPreview.files.slice(0, 8)" :key="file">{{ file }}</li>
          <li v-if="rewindPreview.files.length > 8">…等共 {{ rewindPreview.files.length }} 个文件</li>
        </ul>
        <label v-if="rewindPreview && rewindPreview.files.length" class="ai-chat__rewind-check">
          <input v-model="rewindRestoreCode" type="checkbox" />
          <span>同时回退代码修改（终端命令产生的改动不会被回退）</span>
        </label>
        <template #actions>
          <UiButton variant="secondary" :disabled="rewinding" @click="rewindTarget = null">
            取消
          </UiButton>
          <UiButton variant="danger" :loading="rewinding" @click="confirmRewind">回退</UiButton>
        </template>
      </UiDialog>
    </aside>

    <Transition v-bind="collapseWidth">
      <div v-if="sessionsOpen" class="ai-chat__sessions-dock">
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
            :class="{
              'is-active': session.id === activeSessionId,
              'is-pinned': session.pinned,
              'is-running': sessionBusy(session),
            }"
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
                title="单击切换，双击重命名"
                @click="selectSession(session.id)"
                @dblclick.prevent="startRename(session)"
              >
                <LoaderCircle
                  v-if="sessionBusy(session)"
                  :size="11"
                  class="ai-chat__spin ai-chat__session-running"
                  aria-label="正在回答"
                />
                <Pin
                  v-if="session.pinned"
                  :size="10"
                  class="ai-chat__session-pin-mark"
                  aria-hidden="true"
                />
                <span class="ai-chat__session-title">{{ session.title || '未命名对话' }}</span>
                <span class="ai-chat__session-time">{{ formatSessionTime(session.updated_at) }}</span>
              </button>
              <button
                type="button"
                class="ai-chat__session-action is-pin"
                :title="session.pinned ? '取消置顶' : '置顶会话'"
                :aria-pressed="session.pinned"
                @click.stop="togglePin(session)"
              >
                <PinOff v-if="session.pinned" :size="11" />
                <Pin v-else :size="11" />
              </button>
              <button
                type="button"
                class="ai-chat__session-action"
                title="重命名"
                @click.stop="startRename(session)"
              >
                <Pencil :size="11" />
              </button>
              <button
                type="button"
                class="ai-chat__session-action is-danger"
                title="删除会话"
                :disabled="sessionBusy(session)"
                @click.stop="askDelete(session)"
              >
                <Trash2 :size="11" />
              </button>
            </template>
          </div>
          <p v-if="!sessions.length" class="ai-chat__sessions-empty">暂无历史会话</p>
        </div>
      </aside>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* 对话框与会话列表共用的外层容器，横向 flex 排布 */
.ai-chat-shell {
  display: flex;
  flex-shrink: 0;
  min-height: 0;
}

.ai-chat__sessions-dock {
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
  transition:
    background-color 150ms ease,
    left 150ms ease,
    width 150ms ease;
}

.ai-chat__splitter:hover::after,
.ai-chat__splitter:focus-visible::after {
  background: var(--accent);
}

/* 进入引导区：分割线加亮，配合左侧胶囊表达“再往左还有东西” */
.ai-chat__splitter.is-snap::after {
  left: 3px;
  width: 1px;
  background: var(--accent);
}

/*
 * 引导动画：靠近全宽边界时，左侧出现一条细强调线 + 居中弹出的圆形箭头胶囊。
 * 透明度与滑入位移跟着拖动进度走，不再整条覆盖对话内容，也不来回抽动。
 * 这里只给动画、不写文案：松手后会发生什么，留给用户自己发现。
 */
.ai-chat__peek {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  pointer-events: none;
}

/* 左侧 1px 强调线 */
.ai-chat__peek::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 1px;
  background: var(--accent);
  opacity: var(--ai-chat-snap, 0);
}

.ai-chat__peek-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-left: 6px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  box-shadow: 0 1px 4px rgb(15 17 21 / 12%);
  opacity: var(--ai-chat-snap, 0);
  transform: translateX(calc((1 - var(--ai-chat-snap, 0)) * -10px));
  transition:
    opacity 140ms ease,
    transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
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
  position: relative;
  display: flex;
  align-items: center;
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
  transition: padding-right 150ms ease;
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

.ai-chat__session-pin-mark {
  flex-shrink: 0;
  color: var(--accent);
}

.ai-chat__session-time {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 10.5px;
  transition: opacity 150ms ease;
}

/* 后台仍在回答的会话：行首转圈 + 标题蓝色 + 左侧竖条，未悬停也能一眼看出 */
.ai-chat__session-running {
  flex-shrink: 0;
  color: var(--accent);
}

.ai-chat__session.is-running .ai-chat__session-title {
  color: var(--accent-text);
  font-weight: 500;
}

.ai-chat__session.is-running::before {
  content: '';
  position: absolute;
  top: 5px;
  bottom: 5px;
  left: 1px;
  width: 2px;
  border-radius: 1px;
  background: var(--accent);
}

/* 操作按钮覆盖在时间位置，悬停或激活时淡入并隐藏时间，避免行尾预留空白 */
.ai-chat__session-action {
  position: absolute;
  top: 50%;
  right: 28px;
  display: flex;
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
  pointer-events: none;
  transform: translateY(-50%);
  transition:
    background-color 150ms ease,
    color 150ms ease,
    opacity 150ms ease;
}

.ai-chat__session-action.is-pin {
  right: 52px;
}

.ai-chat__session-action.is-danger {
  right: 4px;
}

/* 操作按钮淡入时时间让位，同时给标题右边腾出按钮区的宽度，
   否则长标题文字会压在置顶 / 重命名图标下面 */
.ai-chat__session:hover .ai-chat__session-time,
.ai-chat__session.is-active .ai-chat__session-time,
.ai-chat__session:focus-within .ai-chat__session-time {
  width: 0;
  opacity: 0;
}

.ai-chat__session:hover .ai-chat__session-open,
.ai-chat__session.is-active .ai-chat__session-open,
.ai-chat__session:focus-within .ai-chat__session-open {
  /* 三个按钮占行尾 4px~74px，扣掉 8px 间距后取 64px */
  padding-right: 64px;
}

.ai-chat__session:hover .ai-chat__session-action,
.ai-chat__session.is-active .ai-chat__session-action,
.ai-chat__session:focus-within .ai-chat__session-action,
.ai-chat__session-action:focus-visible {
  opacity: 1;
  pointer-events: auto;
}

.ai-chat__session:hover .ai-chat__session-action:disabled,
.ai-chat__session.is-active .ai-chat__session-action:disabled,
.ai-chat__session:focus-within .ai-chat__session-action:disabled {
  opacity: 0.35;
  cursor: default;
}

.ai-chat__session-action:hover:not(:disabled) {
  background: var(--surface-active);
  color: var(--text);
}

.ai-chat__session-action.is-danger:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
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

.ai-chat__rewind-meta {
  margin-top: 8px;
  color: var(--text);
  font-size: 12px;
  line-height: 1.6;
}

.ai-chat__rewind-files {
  max-height: 132px;
  margin: 8px 0 0;
  padding: 6px 8px;
  overflow-y: auto;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.7;
}

.ai-chat__rewind-check {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 10px;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
  cursor: pointer;
}

.ai-chat__rewind-check input {
  margin: 2px 0 0;
  accent-color: var(--accent);
}

.ai-chat__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  /* 字号缩放：整块消息区按比例缩放，代码块与工具块一起变 */
  zoom: var(--ai-chat-font-scale, 1);
  /*
   * 底部多留 100px：输入框上沿有一只桌宠，最后一条消息滚到底时
   * 会被它挡住，留出这段空白刚好避开。
   */
  padding: 12px 16px 42px;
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

.ai-chat__user-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  align-self: flex-end;
  max-width: 88%;
}

.ai-chat__user {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: 100%;
  padding: 4px 10px;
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

.ai-chat__user-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  padding-right: 2px;
  opacity: 0.65;
  transition: opacity 150ms ease;
}

.ai-chat__user-wrap:hover .ai-chat__user-actions,
.ai-chat__user-actions:focus-within {
  opacity: 1;
}

.ai-chat__msg-action {
  display: inline-flex;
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
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-chat__msg-action:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.ai-chat__msg-action:disabled {
  opacity: 0.4;
  cursor: default;
}

.ai-chat__user-images {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  max-width: 100%;
}

.ai-chat__user-image {
  display: block;
  max-width: 140px;
  max-height: 140px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  object-fit: cover;
  cursor: zoom-in;
}

.ai-chat__user-content {
  line-height: 1.6;
}

.ai-chat__user-content .ai-chat__user-ref {
  margin-right: 5px;
  vertical-align: middle;
}

.ai-chat__user-ref {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 1px 8px;
  overflow: hidden;
  border: none;
  border-radius: 999px;
  background: rgba(127, 127, 127, 0.18);
  color: inherit;
  font-family: inherit;
  font-size: 10.5px;
  line-height: 1.7;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ai-chat__user-ref:hover {
  background: rgba(127, 127, 127, 0.28);
}

.ai-chat__user-ref.is-skill {
  gap: 5px;
  padding: 1px 9px 1px 7px;
  background: rgba(127, 127, 127, 0.14);
  cursor: default;
}

.ai-chat__user-ref.is-skill > svg {
  color: inherit;
  opacity: 0.78;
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
  max-height: 380px;
  padding: 8px;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--surface-muted);
}

/* 列表项禁止被 flex 压缩，避免工具卡片在受限高度下被挤成细条 */
.ai-chat__process-body > * {
  flex-shrink: 0;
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

/* 等待状态条：跟在最后一条消息（执行过程卡片）下面，跟内容一起滚动 */
.ai-chat__waiting {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  align-self: flex-start;
  padding: 2px 2px 0;
  color: var(--text-subtle);
  font-size: 12px;
}

.ai-chat__waiting.is-approval {
  padding: 5px 10px;
  border-radius: 6px;
  background: var(--accent-soft);
}

.ai-chat__waiting.is-question {
  padding: 5px 10px;
  border-radius: 6px;
  background: var(--accent-soft);
}

.ai-chat__waiting-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
}

.ai-chat__waiting.is-approval .ai-chat__waiting-main {
  color: var(--accent);
  font-weight: 600;
  cursor: pointer;
}

.ai-chat__waiting.is-approval .ai-chat__waiting-main:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
  border-radius: 3px;
}

.ai-chat__waiting-hint {
  color: var(--text-subtle);
  font-weight: 400;
  font-size: 11px;
}

.ai-chat__waiting.is-approval .ai-chat__waiting-main:hover .ai-chat__waiting-hint {
  color: var(--accent);
  text-decoration: underline;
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

/* 消息队列：紧贴在输入框上方，层级低于输入框，不会盖住输入框的候选菜单 */
.ai-chat__queue {
  position: relative;
  z-index: 1;
  margin-bottom: 6px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  font-size: 12px;
  color: var(--text-muted);
}

.ai-chat__queue-head {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 2px 4px;
}

.ai-chat__queue-hint {
  margin-left: auto;
  font-size: 11px;
  opacity: 0.75;
}

.ai-chat__queue-list {
  max-height: 132px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.ai-chat__queue-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 4px;
  border-radius: 6px;
}

.ai-chat__queue-item:hover {
  background: var(--surface-hover);
}

.ai-chat__queue-item.is-editing {
  background: var(--accent-soft);
  color: var(--text);
}

.ai-chat__queue-item.is-forced .ai-chat__queue-text {
  color: var(--accent);
}

.ai-chat__queue-main {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.ai-chat__queue-text {
  overflow: hidden;
  flex: 1;
  min-width: 0;
  color: var(--text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__queue-meta {
  flex-shrink: 0;
  font-size: 11px;
  opacity: 0.7;
}

.ai-chat__queue-actions {
  display: flex;
  flex-shrink: 0;
  gap: 2px;
}

.ai-chat__queue-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.ai-chat__queue-action:hover {
  background: var(--surface-active);
  color: var(--text);
}

.ai-chat__queue-action.is-danger:hover {
  color: var(--danger);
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
  z-index: 2;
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

/* @ 文件引用候选列表，向上展开覆盖在对话区上方 */
.ai-chat__mention {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  left: 0;
  z-index: 20;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
}

.ai-chat__mention-list {
  max-height: 220px;
  padding: 4px;
  overflow-y: auto;
}

/* 斜杠菜单要装下「内置指令」和「技能」两组，比 @ 引用列表高一些 */
.ai-chat__mention-list.is-slash {
  max-height: 320px;
}

.ai-chat__mention-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 5px 7px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.ai-chat__mention-item.is-active {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.ai-chat__mention-icon {
  flex-shrink: 0;
  color: var(--text-subtle);
}

.ai-chat__mention-item.is-active .ai-chat__mention-icon {
  color: var(--accent-text);
}

.ai-chat__mention-chevron {
  flex-shrink: 0;
  color: var(--text-muted);
  transition: transform 150ms ease;
}

.ai-chat__mention-chevron.is-open {
  transform: rotate(90deg);
}

/* 文件行占位，与目录行的展开箭头等宽以保证图标对齐 */
.ai-chat__mention-slot {
  flex-shrink: 0;
  width: 12px;
}

.ai-chat__mention-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__mention-empty {
  margin: 0;
  padding: 10px;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

/* / 技能候选列表 */
.ai-chat__skill-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.ai-chat__skill-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__skill-desc {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__mention-item.is-active .ai-chat__skill-desc {
  color: inherit;
  opacity: 0.8;
}

.ai-chat__skill-tag {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--surface-raised, rgba(127, 127, 127, 0.16));
  color: var(--text-subtle);
  font-size: 10.5px;
  line-height: 16px;
}

.ai-chat__mention-item.is-active .ai-chat__skill-tag {
  color: inherit;
  background: rgba(255, 255, 255, 0.18);
}

.ai-chat__mention-group {
  margin: 4px 0 2px;
  padding: 0 7px;
  color: var(--text-subtle);
  font-size: 10.5px;
  letter-spacing: 0.04em;
}

.ai-chat__mention-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--border);
}

.ai-chat__skill-slash {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 10.5px;
}

.ai-chat__mention-item.is-active .ai-chat__skill-slash {
  color: inherit;
}

/* 正在修改历史消息的提示条 */
.ai-chat__editing {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 8px 10px 0;
  padding: 5px 6px 5px 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text-muted);
  font-size: 11px;
}

.ai-chat__editing > svg {
  flex-shrink: 0;
}

.ai-chat__editing-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 输入框内已引用的文件与代码选区标签 */
.ai-chat__refs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 10px 0;
}

.ai-chat__ref {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  height: 22px;
  padding: 0 4px 0 6px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text-muted);
  font-size: 11px;
}

.ai-chat__ref > svg {
  flex-shrink: 0;
  color: var(--accent);
}

.ai-chat__ref.is-skill > svg {
  color: inherit;
}

.ai-chat__ref-label {
  max-width: 190px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__ref-remove {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-chat__ref-remove:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.ai-chat__ref-remove:disabled {
  opacity: 0.4;
  cursor: default;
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
  cursor: zoom-in;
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

/* 字号缩放按钮：用字母当图标，比其他图标按钮窄一点 */
.ai-chat__font-btn {
  width: auto;
  padding: 0 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: -0.02em;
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
  .ai-chat__sessions-panel {
    animation: none;
  }

  .ai-chat__peek-pill,
  .ai-chat__sessions-splitter::after,
  .ai-chat__process-chevron,
  .ai-chat__mention-chevron {
    transition: none;
  }

  .ai-chat__process-head {
    transition: none;
  }

  .ai-chat__composer,
  .ai-chat__input-resize::after,
  .ai-chat__session-open,
  .ai-chat__session-time,
  .ai-chat__session-action,
  .ai-chat__tool-btn,
  .ai-chat__ref-remove,
  .ai-chat__user-ref,
  .ai-chat__send {
    transition: none;
  }
}
</style>
