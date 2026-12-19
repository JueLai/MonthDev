<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  ArrowUp,
  Check,
  FileText,
  LoaderCircle,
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
import UiSelect from '../ui/UiSelect.vue'
import AiModelDialog from './AiModelDialog.vue'
import { getErrorMessage } from '../../api/client'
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
  { label: 'Chat', value: 'chat' },
  { label: 'Agent', value: 'agent' },
] as const

const APPROVAL_OPTIONS = [
  { label: '需审批', value: 'ask' },
  { label: '自动执行', value: 'auto' },
] as const

const messages = computed(() => store.messages(props.projectId))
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

const canSend = computed(() => Boolean(draft.value.trim()) && !busy.value)

async function scrollToBottom() {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

function switchMode(value: string) {
  if (busy.value || currentMode.value === value) return
  store.setMode(props.projectId, value as 'agent' | 'chat')
}

function submit() {
  if (!canSend.value) return
  const text = draft.value
  draft.value = ''
  void store.send(props.projectId, text)
  void scrollToBottom()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    submit()
  }
}

function clear() {
  if (busy.value) return
  store.reset(props.projectId)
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

watch(
  () => [messages.value.length, contentLength.value, busy.value] as const,
  () => {
    void scrollToBottom()
  },
)

watch(
  () => props.projectId,
  () => {
    void scrollToBottom()
  },
)

onMounted(async () => {
  try {
    await store.loadModels()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
  void scrollToBottom()
})
</script>

<template>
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
        <span class="ai-chat__name">AI 助手</span>
        <div class="ai-chat__modes" role="group" aria-label="对话模式">
          <button
            v-for="item in MODE_OPTIONS"
            :key="item.value"
            type="button"
            class="ai-chat__mode"
            :class="{ 'is-active': currentMode === item.value }"
            :disabled="busy"
            @click="switchMode(item.value)"
          >
            {{ item.label }}
          </button>
        </div>
        <button
          type="button"
          class="ai-chat__icon"
          title="清空对话"
          :disabled="busy || !messages.length"
          @click="clear"
        >
          <Trash2 :size="13" />
        </button>
        <button type="button" class="ai-chat__icon" title="关闭面板" @click="emit('close')">
          <X :size="14" />
        </button>
      </div>

      <div class="ai-chat__settings">
        <UiSelect v-model="modelValue" :options="modelOptions" placeholder="默认模型" />
        <UiSelect
          v-if="currentMode === 'agent'"
          v-model="approvalValue"
          :options="[...APPROVAL_OPTIONS]"
          :disabled="busy"
        />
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
        <div v-if="message.role === 'user'" class="ai-chat__user">{{ message.text }}</div>

        <div v-else class="ai-chat__answer">
          <template v-for="(block, index) in message.blocks" :key="`${message.id}-${index}`">
            <div
              v-if="block.type === 'text'"
              class="ai-chat__text"
              v-html="renderText(block.text)"
            />

            <div v-else-if="isToolBlock(block)" class="ai-chat__tool" :class="{ 'is-error': block.state === 'error' }">
              <div class="ai-chat__tool-head">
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
              </div>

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
      <form class="ai-chat__composer" @submit.prevent="submit()">
        <textarea
          v-model="draft"
          class="ai-chat__input"
          rows="3"
          :placeholder="
            currentMode === 'agent'
              ? '描述要实现的功能或要修复的问题…'
              : '询问项目里的代码或实现…'
          "
          @keydown="handleKeydown"
        />
        <div class="ai-chat__actions">
          <span class="ai-chat__hint">
            {{
              !store.models.length
                ? '使用默认模型'
                : currentMode === 'chat'
                  ? '只读问答'
                  : currentApproval === 'ask'
                    ? '写操作与命令需审批'
                    : '命令自动执行'
            }}
          </span>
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
          <UiButton v-else variant="primary" size="sm" type="submit" :disabled="!canSend">
            <ArrowUp :size="12" />
            发送
          </UiButton>
        </div>
      </form>
    </footer>

    <AiModelDialog v-model:visible="modelDialog" />
  </aside>
</template>

<style scoped>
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
  gap: 8px;
  padding: 8px 10px 10px;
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

.ai-chat__modes {
  display: flex;
  flex-shrink: 0;
  padding: 2px;
  border-radius: 4px;
  background: var(--surface-hover);
}

.ai-chat__mode {
  height: 20px;
  padding: 0 8px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-chat__mode.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--border);
}

.ai-chat__mode:disabled {
  cursor: default;
  opacity: 0.6;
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

.ai-chat__settings {
  display: flex;
  gap: 6px;
}

.ai-chat__settings :deep(.ui-select) {
  flex: 1;
  min-width: 0;
}

.ai-chat__settings :deep(.ui-select__trigger) {
  height: 26px;
  font-size: 12px;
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
  align-self: flex-end;
  max-width: 88%;
  padding: 7px 10px;
  border-radius: 4px;
  background: var(--solid-bg);
  color: var(--solid-text);
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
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
  padding: 6px 8px;
  color: var(--text-muted);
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
  padding: 10px 12px 12px;
  border-top: 1px solid var(--border);
}

.ai-chat__composer {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  transition: border-color 150ms ease;
}

.ai-chat__composer:focus-within {
  border-color: var(--accent);
}

.ai-chat__input {
  display: block;
  width: 100%;
  box-sizing: border-box;
  min-height: 58px;
  max-height: 130px;
  padding: 8px 10px 0;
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

.ai-chat__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 7px 7px 10px;
}

.ai-chat__hint {
  overflow: hidden;
  color: var(--text-disabled);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__spin,
  .ai-chat__caret {
    animation: none;
  }
}
</style>
