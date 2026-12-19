<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  ArrowUp,
  Check,
  ChevronDown,
  FileText,
  History,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Square,
  SquarePen,
  Terminal,
  Trash2,
  X,
} from 'lucide-vue-next'
import MarkdownIt from 'markdown-it'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiSelect from '../ui/UiSelect.vue'
import AiModelDialog from './AiModelDialog.vue'
import { getErrorMessage } from '../../api/client'
import type { AiChatSession } from '../../api/aiChat'
import type { AiChatBlock } from '../../stores/aiChat'
import { useAiChatStore } from '../../stores/aiChat'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const store = useAiChatStore()
const toast = useToastStore()

const draft = ref('')
const scroller = ref<HTMLElement | null>(null)
const modelDialog = ref(false)

const MIN_WIDTH = 300
const MAX_WIDTH = 760
const WIDTH_KEY = 'monthdev.ai.width'

function readWidth() {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY))
    if (Number.isFinite(value) && value >= MIN_WIDTH) return Math.min(value, MAX_WIDTH)
  } catch {
    // 本地存储不可用时使用默认宽度
  }
  return 380
}

const width = ref(readWidth())

function setWidth(next: number) {
  width.value = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, next))
}

function persistWidth() {
  try {
    localStorage.setItem(WIDTH_KEY, String(width.value))
  } catch {
    // 本地存储不可用时忽略
  }
}

function startResize(event: PointerEvent) {
  if (event.button !== 0) return

  const startX = event.clientX
  const startWidth = width.value
  document.body.classList.add('is-resizing')

  function handleMove(moveEvent: PointerEvent) {
    setWidth(startWidth + startX - moveEvent.clientX)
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
  setWidth(width.value + (event.key === 'ArrowLeft' ? 16 : -16))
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

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true })
const linkOpen =
  markdown.renderer.rules.link_open ??
  ((tokens, index, options, _, self) => self.renderToken(tokens, index, options))
markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index].attrSet('target', '_blank')
  tokens[index].attrSet('rel', 'noopener noreferrer')
  return linkOpen(tokens, index, options, env, self)
}

function renderText(text: string) {
  return markdown.render(text)
}

const MODE_OPTIONS = [
  { label: 'Agent', value: 'agent' },
  { label: 'Chat', value: 'chat' },
] as const

const APPROVAL_OPTIONS = [
  { label: '需审批', value: 'ask' },
  { label: '自动审批', value: 'auto' },
] as const

const messages = computed(() => store.messages(props.projectId))
const sessions = computed(() => store.sessionList(props.projectId))
const activeSessionId = computed(() => store.activeSessionId(props.projectId))
const busy = computed(() => store.isBusy(props.projectId))
const currentMode = computed(() => store.mode(props.projectId))
const currentApproval = computed(() => store.approvalMode(props.projectId))

const modelOptions = computed(() => [
  ...store.models.map((item) => ({ label: item.name, value: item.id })),
  { label: '＋ 接入模型…', value: '__add__' },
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

const contentLength = computed(() =>
  messages.value.reduce(
    (total, message) =>
      total +
      message.blocks.reduce(
        (sum, block) => sum + (block.type === 'text' ? block.text.length : 1),
        0,
      ),
    0,
  ),
)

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

function isToolBlock(block: AiChatBlock): block is Extract<AiChatBlock, { type: 'tool' }> {
  return block.type === 'tool'
}

function toolIcon(tool: string) {
  if (tool === 'command') return Terminal
  if (tool === 'search') return Search
  if (tool === 'write') return SquarePen
  if (tool === 'delete') return Trash2
  return FileText
}

function approvalLabel(block: Extract<AiChatBlock, { type: 'tool' }>) {
  if (!block.approval) return ''
  if (block.approval.state === 'pending') return '等待审批'
  if (block.approval.state === 'approved') return '已允许'
  if (block.approval.state === 'canceled') return '已取消'
  return '已拒绝'
}

/** 是否包含可折叠的下发输出（命令、输出日志或改动差异） */
function hasToolDetail(block: Extract<AiChatBlock, { type: 'tool' }>) {
  const detail = block.detail
  return Boolean(detail?.command || detail?.output?.length || detail?.diff?.length)
}

/** 记录用户手动展开的工具块，默认全部折叠 */
const expandedTools = ref<Set<string>>(new Set())

function toggleTool(id: string) {
  const next = new Set(expandedTools.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedTools.value = next
}

watch(
  () => [messages.value.length, contentLength.value, busy.value] as const,
  () => {
    void scrollToBottom()
  },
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
  try {
    await store.loadModels()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
  await loadProjectChats(props.projectId)
})
</script>

<template>
  <div class="ai-chat-shell">
    <aside class="ai-chat" :style="{ width: `${width}px` }">
      <div
        class="ai-chat__splitter"
        role="separator"
        aria-orientation="vertical"
        :aria-valuemin="MIN_WIDTH"
        :aria-valuemax="MAX_WIDTH"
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
          <button type="button" class="ai-chat__icon" title="关闭面板" @click="emit('close')">
            <X :size="14" />
          </button>
        </div>
      </header>

      <div ref="scroller" class="ai-chat__body">
        <p v-if="!messages.length" class="ai-chat__empty">
          {{
            currentMode === 'agent'
              ? 'Agent 模式可以读取代码、修改文件并执行命令。描述你的需求，写操作与命令会按审批设置处理。'
              : 'Chat 模式只读问答：可以阅读代码、搜索项目，但不会修改文件或执行命令。'
          }}
        </p>

        <template v-for="message in messages" :key="message.id">
          <div v-if="message.role === 'user'" class="ai-chat__user">
            <div v-if="message.images?.length" class="ai-chat__user-images">
              <img
                v-for="(src, imageIndex) in message.images"
                :key="imageIndex"
                class="ai-chat__user-image"
                :src="src"
                alt="上传的图片"
              />
            </div>
            <span v-if="message.text" class="ai-chat__user-text">{{ message.text }}</span>
          </div>

          <div v-else class="ai-chat__answer">
            <template v-for="(block, index) in message.blocks" :key="`${message.id}-${index}`">
              <div
                v-if="block.type === 'text'"
                class="ai-chat__text"
                v-html="renderText(block.text)"
              />

              <div v-else-if="isToolBlock(block)" class="ai-chat__tool" :class="{ 'is-error': block.state === 'error' }">
                <button
                  type="button"
                  class="ai-chat__tool-head"
                  :class="{ 'is-toggle': hasToolDetail(block) }"
                  :aria-expanded="hasToolDetail(block) ? expandedTools.has(block.id) : undefined"
                  @click="toggleTool(block.id)"
                >
                  <component :is="toolIcon(block.tool)" :size="12" class="ai-chat__tool-icon" />
                  <span class="ai-chat__tool-title">{{ block.title }}</span>
                  <span class="ai-chat__tool-summary">{{ block.summary }}</span>
                  <LoaderCircle
                    v-if="block.state === 'running'"
                    :size="12"
                    class="ai-chat__spin"
                  />
                  <Check v-else-if="block.state === 'done'" :size="12" class="ai-chat__ok" />
                  <Square
                    v-else-if="block.state === 'stopped'"
                    :size="10"
                    class="ai-chat__stopped"
                  />
                  <ChevronDown
                    v-if="hasToolDetail(block)"
                    :size="12"
                    class="ai-chat__tool-chevron"
                    :class="{ 'is-collapsed': !expandedTools.has(block.id) }"
                  />
                </button>

                <div v-if="block.approval" class="ai-chat__approval">
                  <span class="ai-chat__approval-label">{{ approvalLabel(block) }}</span>
                  <div v-if="block.approval.state === 'pending'" class="ai-chat__approval-actions">
                    <button
                      type="button"
                      class="ai-chat__approve"
                      @click="decide(block.approval.id, true)"
                    >
                      允许
                    </button>
                    <button
                      type="button"
                      class="ai-chat__reject"
                      @click="decide(block.approval.id, false)"
                    >
                      拒绝
                    </button>
                  </div>
                </div>

                <template v-if="expandedTools.has(block.id)">
                  <pre v-if="block.detail?.command" class="ai-chat__cmd">{{ block.detail.command }}</pre>
                  <pre v-if="block.detail?.output?.length" class="ai-chat__out">{{
                    block.detail.output.join('\n')
                  }}</pre>
                  <div v-if="block.detail?.diff?.length" class="ai-chat__diff">
                    <div
                      v-for="(line, lineIndex) in block.detail.diff"
                      :key="lineIndex"
                      class="ai-chat__diff-line"
                      :class="`is-${line.type}`"
                    >
                      {{ line.text }}
                    </div>
                  </div>
                </template>
              </div>
            </template>

            <span v-if="message.streaming" class="ai-chat__caret" aria-hidden="true" />
            <p v-if="message.error" class="ai-chat__error">{{ message.error }}</p>
          </div>
        </template>

        <div v-if="busy" class="ai-chat__typing">
          <LoaderCircle :size="12" class="ai-chat__spin" />
          {{ currentMode === 'agent' ? 'Agent 正在处理…' : '正在回答…' }}
        </div>
      </div>

      <footer class="ai-chat__foot">
        <form
          class="ai-chat__composer"
          :class="{ 'is-dragging': dragging }"
          @submit.prevent="submit()"
          @paste="handlePaste"
          @dragover="handleDragOver"
          @dragleave="handleDragLeave"
          @drop.prevent="handleDrop"
        >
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
            v-model="draft"
            class="ai-chat__input"
            rows="2"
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
                :options="[...APPROVAL_OPTIONS]"
                :disabled="busy"
              />
              <UiSelect
                v-model="modeValue"
                class="ai-chat__tool-select"
                :options="[...MODE_OPTIONS]"
                :disabled="busy"
              />
              <UiSelect
                v-model="modelValue"
                class="ai-chat__tool-select is-model"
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
  color: var(--accent);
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
  padding: 12px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.ai-chat__empty {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.7;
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

.ai-chat__text {
  margin: 0;
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.7;
  word-break: break-word;
}

.ai-chat__text :deep(p) {
  margin: 0 0 6px;
}

.ai-chat__text :deep(p:last-child) {
  margin-bottom: 0;
}

.ai-chat__text :deep(ul),
.ai-chat__text :deep(ol) {
  margin: 4px 0;
  padding-left: 18px;
}

.ai-chat__text :deep(li) {
  margin: 2px 0;
}

.ai-chat__text :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-hover);
  font-family: var(--font-mono);
  font-size: 11.5px;
  word-break: break-word;
}

.ai-chat__text :deep(pre) {
  margin: 6px 0;
  padding: 8px 9px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--code-bg);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.6;
}

.ai-chat__text :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: inherit;
}

.ai-chat__text :deep(a) {
  color: var(--accent);
}

.ai-chat__tool {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.ai-chat__tool.is-error {
  border-color: var(--danger);
}

.ai-chat__tool-head {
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
}

.ai-chat__tool-head.is-toggle {
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ai-chat__tool-head.is-toggle:hover {
  background: var(--surface-hover);
}

.ai-chat__tool-head:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ai-chat__tool-icon {
  flex-shrink: 0;
}

.ai-chat__tool-title {
  flex-shrink: 0;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
}

.ai-chat__tool-summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__ok {
  flex-shrink: 0;
  color: var(--success, #2f9e44);
}

.ai-chat__stopped {
  flex-shrink: 0;
  color: var(--text-subtle);
}

.ai-chat__tool-chevron {
  flex-shrink: 0;
  color: var(--text-subtle);
  transition: transform 150ms ease;
}

.ai-chat__tool-chevron.is-collapsed {
  transform: rotate(-90deg);
}

.ai-chat__approval {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-top: 1px solid var(--border);
}

.ai-chat__approval-label {
  color: var(--text-muted);
  font-size: 11.5px;
}

.ai-chat__approval-actions {
  display: flex;
  gap: 6px;
}

.ai-chat__approve,
.ai-chat__reject {
  height: 22px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ai-chat__approve {
  color: var(--text);
}

.ai-chat__approve:hover {
  background: var(--surface-hover);
}

.ai-chat__reject {
  color: var(--danger);
}

.ai-chat__reject:hover {
  background: var(--danger-soft);
}

.ai-chat__cmd,
.ai-chat__out {
  margin: 0;
  max-height: 160px;
  padding: 7px 9px;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--code-bg);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-chat__cmd {
  color: var(--text);
}

.ai-chat__diff {
  max-height: 220px;
  padding: 6px 0;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--code-bg);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.6;
}

.ai-chat__diff-line {
  padding: 0 9px;
  white-space: pre-wrap;
  word-break: break-all;
}

.ai-chat__diff-line.is-add {
  background: rgba(47, 158, 68, 0.12);
  color: var(--success, #2f9e44);
}

.ai-chat__diff-line.is-remove {
  background: rgba(224, 49, 49, 0.12);
  color: var(--danger);
}

.ai-chat__diff-line.is-context {
  color: var(--text-muted);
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
  border-top: 1px solid var(--border);
}

.ai-chat__composer {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg);
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease;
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
  max-height: 140px;
  padding: 10px 10px 4px;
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
  gap: 2px;
  width: auto;
  height: 26px;
  padding: 0 4px;
  border-color: transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  /* 不能用 line-height: 1，否则 g / p 等带下伸部的字符会被裁掉 */
  line-height: normal;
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
  width: 12px;
  height: 12px;
}

.ai-chat__composer :deep(.ai-chat__tool-select.is-model .ui-select__label) {
  max-width: 110px;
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
  .ai-chat__tool-chevron {
    transition: none;
  }

  .ai-chat__tool-head.is-toggle {
    transition: none;
  }

  .ai-chat__composer,
  .ai-chat__tool-btn,
  .ai-chat__send {
    transition: none;
  }
}
</style>
