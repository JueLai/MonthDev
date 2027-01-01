<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  ArrowUp,
  ChevronDown,
  Copy,
  LoaderCircle,
  Play,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquareTerminal,
  TextQuote,
  Trash2,
} from 'lucide-vue-next'
import UiContextMenu from '../ui/UiContextMenu.vue'
import { SEPARATOR, type UiMenuEntry } from '../ui/contextMenu'
import UiSelect from '../ui/UiSelect.vue'
import UiImagePreview from '../ui/UiImagePreview.vue'
import AiChatTextBlock from '../aichat/AiChatTextBlock.vue'
import AiModelDialog from '../aichat/AiModelDialog.vue'
import { getErrorMessage } from '../../api/client'
import { collapseHeight } from '../../utils/collapse'
import { useChatDraft } from '../../utils/chatDraft'
import { useImageAttachments } from '../../utils/imageAttachments'
import type { TerminalChatMode } from '../../api/terminal'
import type { AiChatBlock } from '../../utils/aiChatMessage'
import { useAiChatStore } from '../../stores/aiChat'
import { useSettingsPanelStore } from '../../stores/settingsPanel'
import { useTerminalChatStore, type TerminalChatMessage } from '../../stores/terminalChat'
import { useToastStore } from '../../stores/toast'

const props = withDefaults(
  defineProps<{
    projectId: string
    sessionId: string
    state: 'running' | 'exited'
    width?: number
  }>(),
  {
    width: 340,
  },
)

const store = useTerminalChatStore()
const aiStore = useAiChatStore()
const toast = useToastStore()
const draft = ref('')
const scroller = ref<HTMLElement | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)
const executed = ref<Set<string>>(new Set())
const outputs = ref<Record<string, string>>({})
const runningKey = ref('')
/** 工具卡片的展开状态，默认折叠 */
const expanded = ref<Set<string>>(new Set())
const modelDialog = ref(false)
const settingsPanel = useSettingsPanelStore()

/** 打开通用设置面板的 Agent 页；有项目就落在工作区作用域 */
function openSettings(): void {
  settingsPanel.open('ai.agents', { projectId: props.projectId })
}
const previewSrc = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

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

const previewVisible = computed({
  get: () => Boolean(previewSrc.value),
  set: (value: boolean) => {
    if (!value) previewSrc.value = ''
  },
})

/** 输入框草稿按 项目 + 终端会话存本地，切换页面或刷新后恢复文本与图片附件 */
const chatDraft = useChatDraft({
  projectId: () => props.projectId,
  scope: () => 'terminal',
  sessionKey: () => props.sessionId,
  watchSource: () => [draft.value, attachments.value],
  read: () => ({
    content: draft.value,
    references: [],
    skill: null,
    images: [...attachments.value],
  }),
  write: (snapshot) => {
    draft.value = snapshot.content
    attachments.value = [...snapshot.images]
  },
})

function openImagePreview(src: string) {
  if (src) previewSrc.value = src
}

/** 复用代码页的 Markdown 文本块组件，保证渲染表现一致。 */
function textBlock(text: string): Extract<AiChatBlock, { type: 'text' }> {
  return { type: 'text', text }
}

function pickImages() {
  fileInput.value?.click()
}

const MODE_OPTIONS = [
  { label: '自动执行', value: 'auto' },
  { label: '手动确认', value: 'manual' },
]

const modelOptions = computed(() => [
  ...aiStore.models
    .filter((item) => item.enabled !== false)
    .map((item) => ({ label: item.name, value: item.id, icon: Sparkles })),
  { label: '接入模型…', value: '__add__', icon: Plus },
])

const modelValue = computed({
  get: () => aiStore.selectedModelId,
  set: (value: string) => {
    if (value === '__add__') {
      modelDialog.value = true
      return
    }
    aiStore.selectModel(value)
  },
})

function isExpanded(key: string) {
  return expanded.value.has(key)
}

function blockKey(messageId: string, index: number) {
  return `${messageId}:${index}`
}

function toggleExpanded(key: string) {
  const next = new Set(expanded.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expanded.value = next
}

function formatDuration(ms: number) {
  if (!ms) return ''
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`
}

const messages = computed(() => store.messages(props.sessionId))
const busy = computed(() => store.isBusy(props.sessionId))
const currentMode = computed(() => store.mode(props.sessionId))
const modeValue = computed({
  get: () => currentMode.value,
  set: (value: string) => {
    if (busy.value || currentMode.value === value) return
    store.setMode(props.sessionId, value as TerminalChatMode)
  },
})
const contentLength = computed(() =>
  messages.value.reduce(
    (total, message) =>
      total +
      message.text.length +
      (message.blocks ?? []).reduce(
        (sum, block) => sum + (block.type === 'text' ? block.text.length : 1),
        0,
      ),
    0,
  ),
)
const canSend = computed(
  () =>
    props.state === 'running' &&
    !busy.value &&
    (Boolean(draft.value.trim()) || attachments.value.length > 0),
)

async function scrollToBottom() {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

function submit() {
  if (!canSend.value) return
  const text = draft.value
  const images = [...attachments.value]
  // 发送后清空输入框与草稿
  chatDraft.clear()
  void store.send(props.projectId, props.sessionId, text, {
    images,
    modelId: aiStore.selectedModelId,
  })
  void scrollToBottom()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    submit()
  }
}

/** 最后一轮因步数上限结束时，允许点“继续”接着跑 */
function canContinue(message: TerminalChatMessage) {
  return (
    message.status === 'max_steps' &&
    !busy.value &&
    props.state === 'running' &&
    message.id === messages.value[messages.value.length - 1]?.id
  )
}

function continueRun() {
  if (busy.value || props.state !== 'running') return
  void store.send(props.projectId, props.sessionId, '继续', {
    modelId: aiStore.selectedModelId,
  })
  void scrollToBottom()
}

function stop() {
  void store.stop(props.projectId, props.sessionId)
}

// ------------------------------------------------------------ 消息区右键菜单（复制 / 引用到输入框）

/** 选区不是响应式的，右键时就把落点消息与选中文本当场记下来 */
const messageMenu = ref<{ x: number; y: number; messageId: string; selection: string } | null>(null)

const menuMessage = computed<TerminalChatMessage | undefined>(() =>
  messageMenu.value
    ? messages.value.find((item) => item.id === messageMenu.value?.messageId)
    : undefined,
)

/** 整段文本：用户消息取原文，助手消息取文本块（带命令时一并拼上） */
function messagePlainText(message: TerminalChatMessage): string {
  if (message.role === 'user') return message.text.trim()
  const body = (message.blocks ?? [])
    .map((block) => {
      if (block.type === 'text') return block.text.trim()
      if (block.type === 'command') return `\`${block.command}\``
      return block.step.command ? `\`${block.step.command}\`` : ''
    })
    .filter(Boolean)
    .join('\n\n')
  return (body || message.text).trim()
}

/** 右键落在消息上才接管；空白处不弹菜单（原生菜单由全局拦截抑制） */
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
    { key: 'quote', label: '引用到输入框', icon: TextQuote, disabled: !message },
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

function clear() {
  if (busy.value) return
  executed.value = new Set()
  outputs.value = {}
  expanded.value = new Set()
  void store.reset(props.projectId, props.sessionId)
}

function isExecuted(messageId: string, index: number) {
  return executed.value.has(`${messageId}:${index}`)
}

async function runCommand(messageId: string, index: number, command: string) {
  const key = `${messageId}:${index}`
  if (runningKey.value || props.state !== 'running') return
  runningKey.value = key
  try {
    const output = await store.runCommand(
      props.projectId,
      props.sessionId,
      command,
      aiStore.selectedModelId,
    )
    executed.value = new Set(executed.value).add(key)
    outputs.value = { ...outputs.value, [key]: output }
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    runningKey.value = ''
  }
}

watch(
  () => [messages.value.length, contentLength.value, busy.value] as const,
  () => {
    void scrollToBottom()
  },
)

onMounted(async () => {
  chatDraft.load()
  try {
    await aiStore.loadModels()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
})
</script>

<template>
  <aside class="term-chat" :style="{ width: `${width}px` }">
    <header class="term-chat__head">
      <div class="term-chat__top">
        <span class="term-chat__badge">
          <Sparkles :size="13" />
        </span>
        <span class="term-chat__name">July</span>
        <button
          type="button"
          class="term-chat__icon"
          title="AI 设置"
          @click="openSettings"
        >
          <SlidersHorizontal :size="13" />
        </button>
        <button
          type="button"
          class="term-chat__icon"
          title="清空对话"
          :disabled="busy || !messages.length"
          @click="clear"
        >
          <Trash2 :size="13" />
        </button>
      </div>
    </header>

    <div ref="scroller" class="term-chat__body" @contextmenu="openMessageMenu">
      <p v-if="!messages.length" class="term-chat__empty">
        {{
          currentMode === 'auto'
            ? '描述你要做的事，AI 会直接在当前终端执行命令，读取输出后继续处理。'
            : '描述你要做的事，AI 会给出待执行命令，点击运行后才写入终端。'
        }}
      </p>

      <template v-for="message in messages" :key="message.id">
        <div
          v-if="message.role === 'user'"
          class="term-chat__user-wrap"
          :data-msg-id="message.id"
        >
          <div v-if="message.images?.length" class="term-chat__user-images">
            <img
              v-for="(src, imageIndex) in message.images"
              :key="imageIndex"
              class="term-chat__user-image"
              :src="src"
              alt="上传的图片"
              title="双击放大预览"
              @dblclick="openImagePreview(src)"
            />
          </div>
          <div v-if="message.text" class="term-chat__user">
            <span class="term-chat__user-text">{{ message.text }}</span>
          </div>
        </div>

        <div v-else class="term-chat__answer" :data-msg-id="message.id">
          <div v-if="!message.blocks?.length && message.text" class="term-chat__text">
            <AiChatTextBlock
              :block="textBlock(message.text)"
              @preview-image="openImagePreview"
            />
          </div>

          <template v-for="(block, index) in message.blocks" :key="`${message.id}-${index}`">
            <AiChatTextBlock
              v-if="block.type === 'text'"
              :block="textBlock(block.text)"
              @preview-image="openImagePreview"
            />

            <div v-else class="term-chat__tool">
              <div
                class="term-chat__tool-head"
                role="button"
                tabindex="0"
                :aria-expanded="isExpanded(blockKey(message.id, index))"
                @click="toggleExpanded(blockKey(message.id, index))"
                @keydown.enter.prevent="toggleExpanded(blockKey(message.id, index))"
                @keydown.space.prevent="toggleExpanded(blockKey(message.id, index))"
              >
                <SquareTerminal :size="12" class="term-chat__tool-icon" />
                <span class="term-chat__tool-title">
                  {{ block.type === 'step' ? '执行命令' : '建议命令' }}
                </span>
                <span class="term-chat__tool-summary">
                  {{ block.type === 'step' ? block.step.command : block.command }}
                </span>
                <span
                  v-if="block.type === 'step' && block.step.duration_ms"
                  class="term-chat__tool-meta"
                >
                  {{ formatDuration(block.step.duration_ms) }}
                </span>
                <button
                  v-if="block.type === 'command'"
                  type="button"
                  class="term-chat__run"
                  :disabled="
                    state !== 'running' ||
                    isExecuted(message.id, index) ||
                    runningKey === `${message.id}:${index}`
                  "
                  @click.stop="runCommand(message.id, index, block.command)"
                >
                  <LoaderCircle
                    v-if="runningKey === `${message.id}:${index}`"
                    :size="11"
                    class="term-chat__spin"
                  />
                  <Play v-else :size="11" />
                  {{ isExecuted(message.id, index) ? '已运行' : '运行' }}
                </button>
                <ChevronDown
                  :size="12"
                  class="term-chat__tool-chevron"
                  :class="{
                    'is-collapsed': !isExpanded(blockKey(message.id, index)),
                  }"
                />
              </div>

              <Transition v-bind="collapseHeight">
                <div
                  v-if="isExpanded(blockKey(message.id, index))"
                  class="term-chat__tool-detail"
                >
                  <pre v-if="block.type === 'step' && block.step.output" class="term-chat__out">{{
                    block.step.output
                  }}</pre>
                  <p v-if="block.type === 'step' && block.step.error" class="term-chat__err">
                    {{ block.step.error }}
                  </p>
                  <pre
                    v-if="
                      block.type === 'command' &&
                      outputs[blockKey(message.id, index)] !== undefined
                    "
                    class="term-chat__out"
                    >{{ outputs[blockKey(message.id, index)] }}</pre
                  >
                </div>
              </Transition>
            </div>
          </template>

          <span v-if="message.streaming" class="term-chat__caret" aria-hidden="true" />
          <div v-if="message.pendingCommand" class="term-chat__pending">
            <LoaderCircle :size="11" class="term-chat__spin" />
            <span class="term-chat__pending-cmd" :title="message.pendingCommand">
              正在执行：{{ message.pendingCommand }}
            </span>
          </div>
          <p v-if="message.error" class="term-chat__error">{{ message.error }}</p>
          <p v-if="message.status === 'stopped'" class="term-chat__stopped">已停止</p>
          <div v-if="canContinue(message)" class="term-chat__continue">
            <button
              type="button"
              class="term-chat__continue-btn"
              :disabled="busy"
              @click="continueRun()"
            >
              <Play :size="11" />
              继续
            </button>
            <span class="term-chat__continue-tip">
              已达步数上限{{ message.maxSteps ? `（${message.maxSteps} 步）` : '' }}，继续执行下一批步数
            </span>
          </div>
        </div>
      </template>

      <div v-if="busy" class="term-chat__typing">
        <LoaderCircle :size="12" class="term-chat__spin" />
        正在操作终端…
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

    <footer class="term-chat__foot">
      <form
        class="term-chat__composer"
        :class="{ 'is-dragging': dragging }"
        @submit.prevent="submit()"
        @paste="handlePaste"
        @dragover="handleDragOver"
        @dragleave="handleDragLeave"
        @drop.prevent="handleDrop"
      >
        <input
          ref="fileInput"
          class="term-chat__file"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple
          @change="handleFileChange"
        />

        <div v-if="attachments.length" class="term-chat__attachments">
          <div v-for="(src, index) in attachments" :key="index" class="term-chat__attachment">
            <img
              :src="src"
              alt="待发送图片"
              title="双击放大预览"
              @dblclick="openImagePreview(src)"
            />
            <button
              type="button"
              class="term-chat__attachment-remove"
              title="移除图片"
              @click="removeAttachment(index)"
            >
              <Trash2 :size="10" />
            </button>
          </div>
        </div>

        <textarea
          ref="input"
          v-model="draft"
          class="term-chat__input"
          rows="2"
          :placeholder="
            state !== 'running'
              ? '终端已结束，重启后继续'
              : dragging
                ? '松开以上传图片'
                : '告诉 AI 要做什么，例如：查看磁盘占用'
          "
          :disabled="state !== 'running'"
          @keydown="handleKeydown"
        />

        <div class="term-chat__toolbar">
          <div class="term-chat__tools">
            <button
              type="button"
              class="term-chat__tool-btn"
              title="上传图片（支持粘贴、拖拽）"
              :disabled="state !== 'running'"
              @click="pickImages"
            >
              <Plus :size="16" />
            </button>
            <UiSelect
              v-model="modeValue"
              class="term-chat__tool-select"
              menu-class="term-chat__tool-menu"
              :options="[...MODE_OPTIONS]"
              :disabled="busy"
            />
            <UiSelect
              v-model="modelValue"
              class="term-chat__tool-select is-model"
              menu-class="term-chat__tool-menu"
              :options="modelOptions"
              placeholder="默认模型"
            />
          </div>

          <button
            v-if="busy"
            type="button"
            class="term-chat__send is-stop"
            title="停止（打断推理并向前台进程发送 Ctrl+C）"
            @click="stop"
          >
            <Square :size="11" />
          </button>
          <button
            v-else
            type="submit"
            class="term-chat__send"
            title="发送"
            :disabled="!canSend"
          >
            <ArrowUp :size="15" />
          </button>
        </div>
      </form>
    </footer>

    <AiModelDialog v-model:visible="modelDialog" />
    <UiImagePreview v-model:visible="previewVisible" :src="previewSrc" alt="图片预览" />
  </aside>
</template>

<style scoped>
.term-chat {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  min-width: 0;
  border-left: 1px solid var(--border);
  background: var(--surface);
}

.term-chat__head {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  justify-content: center;
  height: 34px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.term-chat__top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.term-chat__badge {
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

.term-chat__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.term-chat__icon {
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

.term-chat__icon:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.term-chat__icon:disabled {
  opacity: 0.4;
  cursor: default;
}

.term-chat__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  padding: 12px 14px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.term-chat__empty {
  margin: auto 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.7;
  text-align: center;
}

/* ---------------------------------------------------------- 用户消息 */
.term-chat__user-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  align-self: flex-end;
  max-width: 88%;
}

.term-chat__user {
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

.term-chat__user-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.term-chat__user-images {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
  max-width: 100%;
}

.term-chat__user-image {
  display: block;
  max-width: 140px;
  max-height: 140px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  object-fit: cover;
  cursor: zoom-in;
}

/* ---------------------------------------------------------- 助手消息 */
.term-chat__answer {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.term-chat__text {
  flex-shrink: 0;
}

.term-chat__tool {
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.term-chat__tool-head {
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

.term-chat__tool-head:hover {
  background: var(--surface-hover);
}

.term-chat__tool-head:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.term-chat__tool-icon {
  flex-shrink: 0;
}

.term-chat__tool-title {
  flex-shrink: 0;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
}

.term-chat__tool-summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.term-chat__tool-meta {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
  white-space: nowrap;
}

.term-chat__tool-chevron {
  flex-shrink: 0;
  color: var(--text-subtle);
  transition: transform 150ms ease;
}

.term-chat__tool-chevron.is-collapsed {
  transform: rotate(-90deg);
}

.term-chat__run {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.term-chat__run:hover:not(:disabled) {
  background: var(--surface-hover);
}

.term-chat__run:disabled {
  opacity: 0.5;
  cursor: default;
}

.term-chat__tool-detail {
  display: flex;
  flex-direction: column;
}

.term-chat__out,
.term-chat__err {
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

.term-chat__err {
  color: var(--danger);
}

.term-chat__caret {
  display: inline-block;
  width: 6px;
  height: 12px;
  background: var(--accent);
  border-radius: 1px;
  animation: term-chat-blink 1s steps(2, start) infinite;
}

@keyframes term-chat-blink {
  to {
    visibility: hidden;
  }
}

.term-chat__error {
  margin: 0;
  padding: 6px 9px;
  border-radius: 4px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 11.5px;
  line-height: 1.6;
}

.term-chat__stopped {
  align-self: flex-start;
  margin: 0;
  color: var(--text-subtle);
  font-size: 11.5px;
}

.term-chat__pending {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text-subtle);
  font-size: 11.5px;
}

.term-chat__pending-cmd {
  min-width: 0;
  overflow: hidden;
  color: var(--text);
  font-family: var(--font-mono);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.term-chat__continue {
  display: flex;
  align-items: center;
  gap: 8px;
}

.term-chat__continue-btn {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.term-chat__continue-btn:hover:not(:disabled) {
  background: var(--surface-hover);
}

.term-chat__continue-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.term-chat__continue-tip {
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.5;
}

.term-chat__typing {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-subtle);
  font-size: 12px;
}

.term-chat__spin {
  animation: term-chat-spin 900ms linear infinite;
}

@keyframes term-chat-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ---------------------------------------------------------- 输入区 */
.term-chat__foot {
  flex-shrink: 0;
  padding: 8px 10px 10px;
}

.term-chat__composer {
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

.term-chat__composer:focus-within {
  border-color: var(--border-strong);
}

.term-chat__composer.is-dragging {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.term-chat__file {
  display: none;
}

.term-chat__attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 10px 0;
}

.term-chat__attachment {
  position: relative;
  width: 56px;
  height: 56px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}

.term-chat__attachment img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  cursor: zoom-in;
}

.term-chat__attachment-remove {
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

.term-chat__attachment-remove:hover:not(:disabled) {
  background: rgba(0, 0, 0, 0.75);
}

.term-chat__input {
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

.term-chat__input::placeholder {
  color: var(--text-subtle);
}

.term-chat__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 8px 8px;
}

.term-chat__tools {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
}

.term-chat__tool-btn {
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

.term-chat__tool-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.term-chat__tool-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

/* 工具栏下拉框：沿用 UiSelect，但压缩成无边框的紧凑样式 */
.term-chat__composer :deep(.term-chat__tool-select.ui-select) {
  flex-shrink: 0;
  min-width: 0;
}

.term-chat__composer :deep(.term-chat__tool-select .ui-select__trigger) {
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
  line-height: normal;
}

.term-chat__composer :deep(.term-chat__tool-select .ui-select__icon) {
  width: 12px;
  height: 12px;
  color: inherit;
}

.term-chat__composer :deep(.term-chat__tool-select .ui-select__label) {
  display: block;
  line-height: normal;
  overflow: visible;
}

.term-chat__composer :deep(.term-chat__tool-select .ui-select__trigger:hover:not(:disabled)) {
  border-color: transparent;
  background: var(--surface-hover);
  color: var(--text);
}

.term-chat__composer :deep(.term-chat__tool-select .ui-select__trigger:focus-visible) {
  border-color: transparent;
  background: var(--surface-hover);
}

.term-chat__composer :deep(.term-chat__tool-select .ui-select__chevron) {
  display: block;
  flex-shrink: 0;
  width: 11px;
  height: 11px;
  margin-top: 2px;
}

.term-chat__composer :deep(.term-chat__tool-select.is-model .ui-select__label) {
  max-width: 110px;
}

:global(.term-chat__tool-menu) {
  padding: 3px;
}

:global(.term-chat__tool-menu .ui-select__option) {
  gap: 6px;
  padding: 4px 6px;
  font-size: 12px;
}

:global(.term-chat__tool-menu .ui-select__option-main) {
  gap: 6px;
}

:global(.term-chat__tool-menu .ui-select__icon) {
  width: 12px;
  height: 12px;
  color: inherit;
}

.term-chat__send {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: var(--accent);
  color: #fff;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    opacity 150ms ease;
}

.term-chat__send:hover:not(:disabled) {
  opacity: 0.88;
}

.term-chat__send.is-stop {
  background: var(--danger);
}

.term-chat__send:disabled {
  background: var(--surface-hover);
  color: var(--text-subtle);
  cursor: default;
}

@media (prefers-reduced-motion: reduce) {
  .term-chat__tool-chevron,
  .term-chat__tool-head,
  .term-chat__run,
  .term-chat__continue-btn,
  .term-chat__spin,
  .term-chat__caret {
    transition: none;
    animation: none;
  }
}
</style>
