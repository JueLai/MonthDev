<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  ArrowUp,
  ChevronRight,
  LoaderCircle,
  Play,
  Sparkles,
  SquareTerminal,
  Trash2,
} from 'lucide-vue-next'
import MarkdownIt from 'markdown-it'
import UiButton from '../ui/UiButton.vue'
import { getErrorMessage } from '../../api/client'
import { collapseHeight } from '../../utils/collapse'
import { mermaidPlugin } from '../../utils/markdownMermaid'
import { useMermaidRender } from '../../utils/mermaid'
import type { TerminalChatMode } from '../../api/terminal'
import { useTerminalChatStore } from '../../stores/terminalChat'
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
const toast = useToastStore()
const draft = ref('')
const scroller = ref<HTMLElement | null>(null)
const executed = ref<Set<string>>(new Set())
const outputs = ref<Record<string, string>>({})
const runningKey = ref('')
/** 工具调用的展开状态，默认折叠 */
const expanded = ref<Set<string>>(new Set())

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

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true })
mermaidPlugin(markdown)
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

useMermaidRender(scroller)

const messages = computed(() => store.messages(props.sessionId))
const busy = computed(() => store.isBusy(props.sessionId))
const currentMode = computed(() => store.mode(props.sessionId))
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
  () => props.state === 'running' && !busy.value && Boolean(draft.value.trim()),
)

async function scrollToBottom() {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

function submit() {
  if (!canSend.value) return
  const text = draft.value
  draft.value = ''
  void store.send(props.projectId, props.sessionId, text)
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
  executed.value = new Set()
  outputs.value = {}
  expanded.value = new Set()
  void store.reset(props.projectId, props.sessionId)
}

function switchMode(value: TerminalChatMode) {
  if (busy.value || currentMode.value === value) return
  store.setMode(props.sessionId, value)
}

function isExecuted(messageId: string, index: number) {
  return executed.value.has(`${messageId}:${index}`)
}

async function runCommand(messageId: string, index: number, command: string) {
  const key = `${messageId}:${index}`
  if (runningKey.value || props.state !== 'running') return
  runningKey.value = key
  try {
    const output = await store.runCommand(props.projectId, props.sessionId, command)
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
</script>

<template>
  <aside class="term-chat" :style="{ width: `${width}px` }">
    <header class="term-chat__head">
      <span class="term-chat__badge">
        <Sparkles :size="13" />
      </span>
      <div class="term-chat__title">
        <span class="term-chat__name">AI 助手</span>
      </div>
      <div class="term-chat__modes" role="group" aria-label="运行模式">
        <button
          type="button"
          class="term-chat__mode"
          :class="{ 'is-active': currentMode === 'auto' }"
          :disabled="busy"
          @click="switchMode('auto')"
        >
          自动
        </button>
        <button
          type="button"
          class="term-chat__mode"
          :class="{ 'is-active': currentMode === 'manual' }"
          :disabled="busy"
          @click="switchMode('manual')"
        >
          手动
        </button>
      </div>
      <button
        type="button"
        class="term-chat__icon"
        title="清空对话"
        :disabled="busy || !messages.length"
        @click="clear"
      >
        <Trash2 :size="13" />
      </button>
    </header>

    <div ref="scroller" class="term-chat__body">
      <p v-if="!messages.length" class="term-chat__empty">
        {{
          currentMode === 'auto'
            ? '描述你要做的事，AI 会直接在当前终端执行命令，读取输出后继续处理。'
            : '描述你要做的事，AI 会给出待执行命令，点击运行后才写入终端。'
        }}
      </p>

      <template v-for="message in messages" :key="message.id">
        <div v-if="message.role === 'user'" class="term-chat__user">
          {{ message.text }}
        </div>
        <div v-else class="term-chat__answer">
          <div
            v-if="!message.blocks?.length && message.text"
            class="term-chat__text"
            v-html="renderText(message.text)"
          />
          <template v-for="(block, index) in message.blocks" :key="`${message.id}-${index}`">
            <div
              v-if="block.type === 'text'"
              class="term-chat__text"
              v-html="renderText(block.text)"
            />

            <div v-else-if="block.type === 'step'" class="term-chat__step">
              <div class="term-chat__cmd">
                <button
                  type="button"
                  class="term-chat__cmd-toggle"
                  :class="{ 'is-expanded': isExpanded(blockKey(message.id, index)) }"
                  :aria-expanded="isExpanded(blockKey(message.id, index))"
                  @click="toggleExpanded(blockKey(message.id, index))"
                >
                  <ChevronRight
                    :size="12"
                    class="term-chat__chevron"
                    :class="{ 'is-open': isExpanded(blockKey(message.id, index)) }"
                  />
                  <SquareTerminal :size="11" class="term-chat__cmd-icon" />
                  <code :class="{ 'is-collapsed': !isExpanded(blockKey(message.id, index)) }">
                    {{ block.step.command }}
                  </code>
                  <span v-if="block.step.duration_ms" class="term-chat__cmd-meta">
                    {{ formatDuration(block.step.duration_ms) }}
                  </span>
                </button>
              </div>
              <Transition v-bind="collapseHeight">
                <div
                  v-if="isExpanded(blockKey(message.id, index))"
                  class="term-chat__step-body"
                >
                  <pre v-if="block.step.output" class="term-chat__out">{{ block.step.output }}</pre>
                  <p v-if="block.step.error" class="term-chat__err">{{ block.step.error }}</p>
                </div>
              </Transition>
            </div>

            <div v-else class="term-chat__step">
              <div class="term-chat__cmd">
                <button
                  type="button"
                  class="term-chat__cmd-toggle"
                  :class="{ 'is-expanded': isExpanded(blockKey(message.id, index)) }"
                  :aria-expanded="isExpanded(blockKey(message.id, index))"
                  @click="toggleExpanded(blockKey(message.id, index))"
                >
                  <ChevronRight
                    :size="12"
                    class="term-chat__chevron"
                    :class="{ 'is-open': isExpanded(blockKey(message.id, index)) }"
                  />
                  <SquareTerminal :size="11" class="term-chat__cmd-icon" />
                  <code :class="{ 'is-collapsed': !isExpanded(blockKey(message.id, index)) }">
                    {{ block.command }}
                  </code>
                </button>
                <button
                  type="button"
                  class="term-chat__run"
                  :disabled="
                    state !== 'running' ||
                    isExecuted(message.id, index) ||
                    runningKey === `${message.id}:${index}`
                  "
                  @click="runCommand(message.id, index, block.command)"
                >
                  <LoaderCircle
                    v-if="runningKey === `${message.id}:${index}`"
                    :size="11"
                    class="term-chat__spin"
                  />
                  <Play v-else :size="11" />
                  {{ isExecuted(message.id, index) ? '已运行' : '运行' }}
                </button>
              </div>
              <Transition v-bind="collapseHeight">
                <div
                  v-if="
                    outputs[blockKey(message.id, index)] &&
                    isExpanded(blockKey(message.id, index))
                  "
                  class="term-chat__step-body"
                >
                  <pre class="term-chat__out">{{ outputs[blockKey(message.id, index)] }}</pre>
                </div>
              </Transition>
            </div>
          </template>

          <span v-if="message.streaming" class="term-chat__caret" aria-hidden="true" />
          <p v-if="message.error" class="term-chat__err">{{ message.error }}</p>
        </div>
      </template>

      <div v-if="busy" class="term-chat__typing">
        <LoaderCircle :size="12" class="term-chat__spin" />
        正在操作终端…
      </div>
    </div>

    <footer class="term-chat__foot">
      <form class="term-chat__composer" @submit.prevent="submit()">
        <textarea
          v-model="draft"
          class="term-chat__input"
          rows="2"
          :placeholder="
            state === 'running' ? '告诉 AI 要做什么，例如：查看磁盘占用' : '终端已结束，重启后继续'
          "
          :disabled="state !== 'running'"
          @keydown="handleKeydown"
        />
        <div class="term-chat__actions">
          <span class="term-chat__hint">
            {{
              currentMode === 'auto'
                ? 'Enter 发送 · 命令自动执行'
                : 'Enter 发送 · 命令需点击运行'
            }}
          </span>
          <UiButton variant="primary" size="sm" type="submit" :disabled="!canSend">
            <ArrowUp :size="12" />
            发送
          </UiButton>
        </div>
      </form>
    </footer>
  </aside>
</template>

<style scoped>
.term-chat {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  width: 340px;
  min-width: 0;
  border-left: 1px solid var(--border);
  background: var(--surface);
}

.term-chat__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 8px 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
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
  color: var(--accent);
}

.term-chat__title {
  display: flex;
  flex: 1;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.term-chat__name {
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

.term-chat__modes {
  display: flex;
  flex-shrink: 0;
  padding: 2px;
  border-radius: 4px;
  background: var(--surface-hover);
}

.term-chat__mode {
  height: 20px;
  padding: 0 7px;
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

.term-chat__mode.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--border);
}

.term-chat__mode:disabled {
  cursor: default;
  opacity: 0.6;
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
  padding: 12px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.term-chat__empty {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.7;
}

.term-chat__user {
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

.term-chat__answer {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.term-chat__text {
  margin: 0;
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.7;
  word-break: break-word;
}

.term-chat__text :deep(p) {
  margin: 0 0 6px;
}

.term-chat__text :deep(p:last-child) {
  margin-bottom: 0;
}

.term-chat__text :deep(ul),
.term-chat__text :deep(ol) {
  margin: 4px 0;
  padding-left: 18px;
}

.term-chat__text :deep(li) {
  margin: 2px 0;
}

.term-chat__text :deep(strong) {
  font-weight: 600;
}

.term-chat__text :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-hover);
  font-family: var(--font-mono);
  font-size: 11.5px;
  word-break: break-word;
}

.term-chat__text :deep(pre) {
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

.term-chat__text :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: inherit;
}

.term-chat__text :deep(a) {
  color: var(--accent);
}

.term-chat__caret {
  display: inline-block;
  width: 6px;
  height: 13px;
  margin-top: 2px;
  border-radius: 1px;
  background: var(--text-muted);
  animation: term-chat-caret 1s steps(1) infinite;
}

@keyframes term-chat-caret {
  50% {
    opacity: 0;
  }
}

.term-chat__step {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.term-chat__cmd {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  color: var(--text-muted);
}

.term-chat__cmd-toggle {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

/* 展开后命令可能换行，图标与首行对齐 */
.term-chat__cmd-toggle.is-expanded {
  align-items: flex-start;
}

.term-chat__cmd-toggle.is-expanded .term-chat__chevron,
.term-chat__cmd-toggle.is-expanded .term-chat__cmd-icon {
  margin-top: 3px;
}

.term-chat__cmd-toggle:hover code {
  color: var(--text);
}

.term-chat__cmd-toggle:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.term-chat__chevron {
  flex-shrink: 0;
  color: var(--text-muted);
  transition: transform 150ms ease;
}

.term-chat__chevron.is-open {
  transform: rotate(90deg);
}

.term-chat__cmd-meta {
  flex-shrink: 0;
  margin-left: auto;
  color: var(--text-disabled);
  font-size: 10.5px;
}

.term-chat__cmd-icon {
  flex-shrink: 0;
}

.term-chat__cmd code {
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}

/* 折叠时命令压成一行，超出用省略号 */
.term-chat__cmd code.is-collapsed {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.term-chat__out {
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

.term-chat__err {
  margin: 0;
  padding: 6px 9px;
  color: var(--danger);
  font-size: 11.5px;
  line-height: 1.6;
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

.term-chat__foot {
  flex-shrink: 0;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--border);
}

.term-chat__composer {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  transition: border-color 150ms ease;
}

.term-chat__composer:focus-within {
  border-color: var(--accent);
}

.term-chat__input {
  display: block;
  width: 100%;
  box-sizing: border-box;
  min-height: 46px;
  max-height: 110px;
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

.term-chat__input::placeholder {
  color: var(--text-subtle);
}

.term-chat__input:disabled {
  color: var(--text-disabled);
}

.term-chat__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 7px 7px 10px;
}

.term-chat__hint {
  overflow: hidden;
  color: var(--text-disabled);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .term-chat__spin,
  .term-chat__caret {
    animation: none;
  }
}
</style>
