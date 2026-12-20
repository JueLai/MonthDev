<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowUp,
  AtSign,
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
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
  TextSelect,
  Trash2,
  Undo2,
  UnfoldHorizontal,
  X,
} from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiImagePreview from '../ui/UiImagePreview.vue'
import UiSelect from '../ui/UiSelect.vue'
import AiChatBlockItem from './AiChatBlock.vue'
import AiBrandWordmark from './AiBrandWordmark.vue'
import AiMessageBar from './AiMessageBar.vue'
import AiModelDialog from './AiModelDialog.vue'
import AiChatSettingsDialog from './AiChatSettingsDialog.vue'
import FileTypeIcon from '../editor/FileTypeIcon.vue'
import { getErrorMessage } from '../../api/client'
import { getAiChatSession, previewAiChatRewind } from '../../api/aiChat'
import type {
  AiChatReference,
  AiChatRewindPreview,
  AiChatSession,
  AiChatSkill,
  AiModelConfig,
} from '../../api/aiChat'
import type { AiChatBlock, AiChatContextTotals, AiChatMessage } from '../../stores/aiChat'
import { useAiChatStore } from '../../stores/aiChat'
import { useEditorStore } from '../../stores/editor'
import { useToastStore } from '../../stores/toast'
import { CONTROL_PANEL_PATH, type FileNode } from '../../types/editor'
import { buildSessionMarkdown, sessionExportFileName } from '../../utils/aiChatExport'
import { collapseHeight, collapseWidth } from '../../utils/collapse'
import { vStickBottom } from '../../utils/stickBottom'

interface EditorSelection {
  path: string
  startLine: number
  endLine: number
  content: string
}

const props = withDefaults(
  defineProps<{ projectId: string; expanded?: boolean; scratchOpen?: boolean }>(),
  {
    expanded: false,
    scratchOpen: false,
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
}>()

const store = useAiChatStore()
const editorStore = useEditorStore()
const toast = useToastStore()

const draft = ref('')
const scroller = ref<HTMLElement | null>(null)
const modelDialog = ref(false)
const settingsDialog = ref(false)
const composer = ref<HTMLFormElement | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)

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
  }

  stopInputResize = stopResize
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
    // 拖到左侧区域无法保留最小宽度时，切换为仅保留对话面板
    if (next > splitLimit()) {
      stopResize()
      emit('expand')
      return
    }
    // 拖到最小宽度以下时自动收起面板
    if (next < MIN_WIDTH) {
      stopResize()
      emit('close')
      return
    }
    setWidth(next)
  }

  function stopResize() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stopResize)
    document.body.classList.remove('is-resizing')
    stopPanelResize = null
    persistWidth()
  }

  stopPanelResize = stopResize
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
  if (next < MIN_WIDTH) {
    emit('close')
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

/** 问答弹窗当前展示的问题下标 */
const qaIndex = ref(0)
/** 每个问题已选的选项标签与自定义输入，与问题下标对齐 */
const qaSelected = ref<string[][]>([])
const qaCustom = ref<string[]>([])

watch(
  () => pendingQuestion.value?.id,
  () => {
    qaIndex.value = 0
    const items = pendingQuestion.value?.questions ?? []
    qaSelected.value = items.map(() => [])
    qaCustom.value = items.map(() => '')
  },
  { immediate: true },
)

const currentQuestion = computed(
  () => pendingQuestion.value?.questions[qaIndex.value] ?? null,
)
const qaTotal = computed(() => pendingQuestion.value?.questions.length ?? 0)

/** 统一问题类型：兼容旧数据的 multi_select 字段，明确标注 plan 为规划问答 */
function qaTypeOf(item: { type?: string; multi_select?: boolean } | null): 'single' | 'multi' | 'plan' {
  if (!item) return 'single'
  if (item.type === 'plan') return 'plan'
  if (item.type === 'multi' || item.multi_select) return 'multi'
  return 'single'
}

const currentQuestionType = computed(() => qaTypeOf(currentQuestion.value))

function toggleQaOption(label: string) {
  const item = currentQuestion.value
  if (!item) return
  const index = qaIndex.value
  const current = qaSelected.value[index] ?? []
  if (qaTypeOf(item) === 'multi') {
    qaSelected.value[index] = current.includes(label)
      ? current.filter((entry) => entry !== label)
      : [...current, label]
    return
  }
  qaSelected.value[index] = current.includes(label) ? [] : [label]
  // 单选模式下选择选项后清空自定义输入，避免同时提交两个答案
  if (qaSelected.value[index]?.length) qaCustom.value[index] = ''
}

function handleQaCustomInput(event: Event) {
  const target = event.target as HTMLInputElement | HTMLTextAreaElement | null
  if (!target) return
  const index = qaIndex.value
  const value = target.value
  qaCustom.value[index] = value
  const item = currentQuestion.value
  // 单选模式下输入自定义回答后取消已选选项
  if (item && qaTypeOf(item) === 'single' && value.trim()) qaSelected.value[index] = []
}

/** 汇总某个问题的最终回答：规划问答取整段文本，其余为已选选项加上非空的自定义文本 */
function qaAnswerOf(index: number): string[] {
  const item = pendingQuestion.value?.questions[index]
  const type = qaTypeOf(item ?? null)
  if (type === 'plan') {
    const text = (qaCustom.value[index] ?? '').trim()
    return text ? [text] : []
  }
  const result = [...(qaSelected.value[index] ?? [])]
  const text = (qaCustom.value[index] ?? '').trim()
  if (text && (type === 'multi' || result.length === 0) && !result.includes(text)) {
    result.push(text)
  }
  return result
}

function switchQuestion(delta: number) {
  const total = qaTotal.value
  if (total <= 1) return
  qaIndex.value = Math.min(total - 1, Math.max(0, qaIndex.value + delta))
}

/** 提交回答：允许不作任何回答直接提交，未作答的问题提交空数组 */
async function submitPendingQuestion() {
  const question = pendingQuestion.value
  if (!question) return
  const answers = question.questions.map((_, index) => qaAnswerOf(index))
  try {
    await store.answerQuestion(props.projectId, question.id, answers)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}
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
  () =>
    (Boolean(draft.value.trim()) ||
      attachments.value.length > 0 ||
      references.value.length > 0 ||
      Boolean(selectedSkill.value)) &&
    !busy.value,
)

// ------------------------------------------------------------ 技能（/ 命令）

const skills = computed(() => store.projectSkills(props.projectId))
const selectedSkill = ref<AiChatSkill | null>(null)
const slashOpen = ref(false)
const slashQuery = ref('')
const slashIndex = ref(0)
let slashStart = -1

const slashRows = computed(() => {
  const query = slashQuery.value.trim().toLowerCase()
  if (!query) return skills.value
  return skills.value.filter(
    (skill) =>
      skill.slash.toLowerCase().includes(query) ||
      skill.name.toLowerCase().includes(query) ||
      skill.description.toLowerCase().includes(query),
  )
})

watch(slashRows, (rows) => {
  if (slashIndex.value >= rows.length) slashIndex.value = Math.max(0, rows.length - 1)
})

function closeSlash() {
  slashOpen.value = false
  slashQuery.value = ''
  slashIndex.value = 0
  slashStart = -1
}

function activateSlashSkill(skill: AiChatSkill) {
  selectedSkill.value = skill
  const el = input.value
  if (el && slashStart >= 0) {
    const pos = el.selectionStart ?? draft.value.length
    draft.value = draft.value.slice(0, slashStart) + draft.value.slice(pos)
    void nextTick(() => {
      const caret = Math.min(slashStart, draft.value.length)
      el.focus()
      el.setSelectionRange(caret, caret)
    })
  }
  closeSlash()
}

function selectSlashSkill() {
  const skill = slashRows.value[slashIndex.value]
  if (skill) activateSlashSkill(skill)
}

function moveSlash(delta: number) {
  const total = slashRows.value.length
  if (!total) return
  slashIndex.value = (slashIndex.value + delta + total) % total
}

function handleInputBlur() {
  closeMention()
  closeSlash()
}

// ------------------------------------------------------------ 文件与代码选区引用

const references = ref<AiChatReference[]>([])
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

/** 引用文件候选：跟随目录树层级渲染，搜索时自动展开命中目录 */
const mentionRows = computed<MentionRow[]>(() => {
  const query = mentionQuery.value.trim().toLowerCase()
  const nodes = query ? filterFileTree(editorStore.tree, query) : editorStore.tree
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
    slashIndex.value = 0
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
  const files = Array.from(event.clipboardData?.items ?? [])
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file))
  if (!files.length) return
  event.preventDefault()
  void addFiles(files)
}

function handleDragOver(event: DragEvent) {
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
  void addFiles(Array.from(event.dataTransfer?.files ?? []))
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

function editUserMessage(message: AiChatMessage) {
  if (busy.value) return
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
  draft.value = ''
  attachments.value = []
  references.value = []
  selectedSkill.value = null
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
    await editorStore.reloadFiles(result.restored_files)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    rewinding.value = false
  }
}

function submit() {
  if (!canSend.value) return
  let text = draft.value
  let skill = selectedSkill.value
  if (!skill && text.trim()) {
    const match = /^\s*\/([A-Za-z0-9_-]+)(?:\s+|$)/.exec(text)
    if (match) {
      const found = skills.value.find(
        (item) => item.slash.toLowerCase() === (match[1] ?? '').toLowerCase(),
      )
      if (found) {
        skill = found
        text = text.slice(match[0].length)
      }
    }
  }
  const activePath = editorStore.activePath || ''
  const activeFile =
    activePath && activePath !== CONTROL_PANEL_PATH ? activePath : ''
  const edit = editingMessage.value
    ? {
        localId: editingMessage.value.id,
        ...(editingMessage.value.serverId ? { serverId: editingMessage.value.serverId } : {}),
      }
    : undefined
  const images = [...attachments.value]
  const refs = [...references.value]
  draft.value = ''
  attachments.value = []
  references.value = []
  selectedSkill.value = null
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
      if (slashRows.value.length) {
        event.preventDefault()
        selectSlashSkill()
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
  store.newChat(props.projectId)
  editingId.value = ''
  deleteTarget.value = null
  references.value = []
  selectedSkill.value = null
  editingMessage.value = null
  rewindTarget.value = null
  closeMention()
  closeSlash()
}

async function selectSession(sessionId: string) {
  if (sessionId === activeSessionId.value) return
  try {
    await store.openSession(props.projectId, sessionId)
    editingId.value = ''
    references.value = []
    selectedSkill.value = null
    editingMessage.value = null
    rewindTarget.value = null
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
  void store.loadSkills(projectId).catch(() => undefined)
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
  // 正在拖拽时卸载组件，清理全局事件监听和拖拽状态类
  stopInputResize?.()
  stopPanelResize?.()
  stopSessionsResize?.()
  // 面板关闭后不再需要会话级订阅，重新挂载时由 store 自动恢复
  store.stopSessionWatch(props.projectId)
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
        context = messageContext
        system = Math.min(message.contextSystemTokens ?? 0, messageContext)
        tool = Math.min(
          message.contextToolTokens ?? 0,
          Math.max(0, messageContext - system),
        )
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

watch(
  () => props.projectId,
  (projectId) => {
    editingId.value = ''
    deleteTarget.value = null
    references.value = []
    selectedSkill.value = null
    editingMessage.value = null
    rewindTarget.value = null
    closeMention()
    closeSlash()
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
  // 热更新后 store 已重建，把仍在服务端运行的回答重新接上（没有遗留连接时是空操作）
  void store.reconnectAfterHmr()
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

      <div ref="scroller" class="ai-chat__body" @scroll.passive="handleScroll">
        <template v-for="view in messageViews" :key="view.message.id">
          <div v-if="view.message.role === 'user'" class="ai-chat__user-wrap">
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

          <div v-else class="ai-chat__answer">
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

        <div v-if="busy" class="ai-chat__typing">
          <LoaderCircle :size="12" class="ai-chat__spin" />
          {{ pendingQuestion ? '等待你的回答…' : currentMode === 'agent' ? 'Agent 正在处理…' : '正在回答…' }}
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
            v-if="pendingQuestion && currentQuestion"
            class="ai-chat__qa"
            role="dialog"
            aria-label="AI 提问"
          >
            <div class="ai-chat__qa-head">
              <MessageCircleQuestionMark :size="13" class="ai-chat__qa-icon" />
              <span class="ai-chat__qa-title">AI 提问</span>
              <span v-if="qaTotal > 1" class="ai-chat__qa-count">{{ qaIndex + 1 }} / {{ qaTotal }}</span>
            </div>
            <div class="ai-chat__qa-body">
              <div class="ai-chat__qa-question">
                <span v-if="currentQuestion.header" class="ai-chat__qa-tag">
                  {{ currentQuestion.header }}
                </span>
                <span v-if="currentQuestionType === 'multi'" class="ai-chat__qa-kind">可多选</span>
                <span class="ai-chat__qa-text">{{ currentQuestion.question }}</span>
              </div>
              <template v-if="currentQuestionType === 'plan'">
                <textarea
                  class="ai-chat__qa-plan"
                  rows="5"
                  :value="qaCustom[qaIndex] ?? ''"
                  placeholder="请描述你的规划或想法…"
                  @input="handleQaCustomInput"
                />
              </template>
              <template v-else>
                <div
                  v-if="currentQuestion.options.length"
                  class="ai-chat__qa-options"
                  role="group"
                  :aria-label="currentQuestion.question"
                >
                  <button
                    v-for="(option, oIndex) in currentQuestion.options"
                    :key="oIndex"
                    type="button"
                    class="ai-chat__qa-option"
                    :class="{ 'is-selected': qaSelected[qaIndex]?.includes(option.label) }"
                    :aria-pressed="qaSelected[qaIndex]?.includes(option.label) ?? false"
                    @click="toggleQaOption(option.label)"
                  >
                    <span
                      class="ai-chat__qa-mark"
                      :class="{ 'is-multi': currentQuestionType === 'multi' }"
                      aria-hidden="true"
                    />
                    <span class="ai-chat__qa-option-text">
                      <span class="ai-chat__qa-option-label">{{ option.label }}</span>
                      <span v-if="option.description" class="ai-chat__qa-option-desc">
                        {{ option.description }}
                      </span>
                    </span>
                  </button>
                </div>
                <input
                  class="ai-chat__qa-custom"
                  type="text"
                  :value="qaCustom[qaIndex] ?? ''"
                  placeholder="其他（输入自定义回答）"
                  @input="handleQaCustomInput"
                  @keydown.enter.prevent
                />
              </template>
            </div>
            <div class="ai-chat__qa-foot">
              <div v-if="qaTotal > 1" class="ai-chat__qa-nav">
                <button
                  type="button"
                  class="ai-chat__qa-nav-btn"
                  title="上一题"
                  :disabled="qaIndex <= 0"
                  @click="switchQuestion(-1)"
                >
                  <ChevronLeft :size="14" />
                  上一题
                </button>
                <button
                  type="button"
                  class="ai-chat__qa-nav-btn"
                  title="下一题"
                  :disabled="qaIndex >= qaTotal - 1"
                  @click="switchQuestion(1)"
                >
                  下一题
                  <ChevronRight :size="14" />
                </button>
              </div>
              <button type="button" class="ai-chat__qa-submit" @click="submitPendingQuestion">
                提交
              </button>
            </div>
          </div>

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

          <div v-if="slashOpen" class="ai-chat__mention" role="listbox" aria-label="选择技能">
            <div class="ai-chat__mention-list">
              <button
                v-for="(skill, index) in slashRows"
                :key="skill.id"
                type="button"
                class="ai-chat__mention-item"
                :class="{ 'is-active': index === slashIndex }"
                role="option"
                :aria-selected="index === slashIndex"
                @mousedown.prevent="activateSlashSkill(skill)"
                @mouseenter="slashIndex = index"
              >
                <Sparkles :size="14" class="ai-chat__mention-icon" />
                <span class="ai-chat__skill-main">
                  <span class="ai-chat__skill-name">{{ skill.name }}</span>
                  <span class="ai-chat__skill-desc">{{ skill.description }}</span>
                </span>
                <span class="ai-chat__skill-slash">/{{ skill.slash }}</span>
              </button>
              <p v-if="!slashRows.length" class="ai-chat__mention-empty">没有匹配的技能</p>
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
            :placeholder="dragging ? '松开以上传图片' : '@引用上下文，/使用技能'"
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
      <AiChatSettingsDialog v-model:visible="settingsDialog" :project-id="props.projectId" />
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
            :class="{ 'is-active': session.id === activeSessionId, 'is-pinned': session.pinned }"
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
                <Pin
                  v-if="session.pinned"
                  :size="10"
                  class="ai-chat__session-pin-mark"
                  aria-hidden="true"
                />
                <span class="ai-chat__session-title">{{ session.title || '未命名对话' }}</span>
                <LoaderCircle
                  v-if="sessionBusy(session)"
                  :size="11"
                  class="ai-chat__spin ai-chat__session-running"
                  aria-label="正在回答"
                />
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

/* 后台仍在回答的会话在行尾转圈，和当前会话无关也能看出来 */
.ai-chat__session-running {
  flex-shrink: 0;
  color: var(--accent);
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

.ai-chat__session:hover .ai-chat__session-time,
.ai-chat__session.is-active .ai-chat__session-time,
.ai-chat__session:focus-within .ai-chat__session-time {
  opacity: 0;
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

/* AI 提问弹窗：悬浮在输入框上方，一次展示一个问题 */
.ai-chat__qa {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  left: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  max-height: min(440px, 62vh);
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 8px 24px rgb(0 0 0 / 16%);
  animation: ai-chat-qa-in 160ms ease;
}

@keyframes ai-chat-qa-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.ai-chat__qa-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 8px 10px 6px;
  color: var(--text-muted);
}

.ai-chat__qa-icon {
  flex-shrink: 0;
  color: var(--text);
}

.ai-chat__qa-title {
  flex: 1;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
}

.ai-chat__qa-count {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 17px;
}

.ai-chat__qa-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  padding: 0 10px 8px;
  overflow-y: auto;
}

.ai-chat__qa-question {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.ai-chat__qa-tag {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
}

.ai-chat__qa-kind {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
}

.ai-chat__qa-text {
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.5;
  word-break: break-word;
}

.ai-chat__qa-options {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-chat__qa-option {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.ai-chat__qa-option:hover {
  background: var(--surface-hover);
}

.ai-chat__qa-option.is-selected {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.ai-chat__qa-option:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.ai-chat__qa-mark {
  flex-shrink: 0;
  width: 12px;
  height: 12px;
  margin-top: 2px;
  border: 1px solid var(--text-subtle);
  border-radius: 50%;
  background: var(--surface);
  transition:
    border-color 150ms ease,
    background-color 150ms ease;
}

.ai-chat__qa-mark.is-multi {
  border-radius: 3px;
}

.ai-chat__qa-option.is-selected .ai-chat__qa-mark {
  border-color: var(--accent);
  background: var(--accent);
  box-shadow: inset 0 0 0 2px var(--surface);
}

.ai-chat__qa-option-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ai-chat__qa-option-label {
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
  word-break: break-word;
}

.ai-chat__qa-option-desc {
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.45;
  word-break: break-word;
}

.ai-chat__qa-custom {
  box-sizing: border-box;
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  outline: none;
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease;
}

.ai-chat__qa-custom::placeholder {
  color: var(--text-subtle);
}

.ai-chat__qa-custom:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

/* 规划问答：大号自由文本框 */
.ai-chat__qa-plan {
  box-sizing: border-box;
  width: 100%;
  min-height: 128px;
  padding: 8px 9px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.6;
  outline: none;
  resize: vertical;
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease;
}

.ai-chat__qa-plan::placeholder {
  color: var(--text-subtle);
}

.ai-chat__qa-plan:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.ai-chat__qa-foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 8px 10px;
  border-top: 1px solid var(--border);
  background: var(--bg);
}

.ai-chat__qa-nav {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
}

.ai-chat__qa-nav-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.ai-chat__qa-nav-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-text);
}

.ai-chat__qa-nav-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.ai-chat__qa-submit {
  flex-shrink: 0;
  height: 28px;
  padding: 0 14px;
  border: 1px solid var(--text);
  border-radius: 5px;
  background: var(--text);
  color: var(--surface);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: filter 150ms ease;
}

.ai-chat__qa-submit:hover {
  filter: brightness(1.06);
}

.ai-chat__qa-nav-btn:focus-visible,
.ai-chat__qa-submit:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__qa {
    animation: none;
  }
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
