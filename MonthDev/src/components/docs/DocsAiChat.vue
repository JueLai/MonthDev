<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { ArrowUp, Bot } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'

interface ChatMessage {
  id: number
  role: 'user' | 'assistant'
  content: string
}

const messages = ref<ChatMessage[]>([])
const draft = ref('')
const scroller = ref<HTMLElement | null>(null)

const suggestions = ['生成项目文档大纲', '总结当前文档内容', '根据代码补充接口说明']

let nextId = 1

async function scrollToBottom() {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

function send(text?: string) {
  const content = (text ?? draft.value).trim()
  if (!content) return

  messages.value.push({ id: nextId++, role: 'user', content })
  messages.value.push({
    id: nextId++,
    role: 'assistant',
    content: '文档 AI 助手尚未接入，当前为占位回复。',
  })
  draft.value = ''
  void scrollToBottom()
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    send()
  }
}
</script>

<template>
  <div class="docs-ai">
    <div class="docs-ai__head">
      <Bot :size="14" />
      <span class="docs-ai__title">AI 助手</span>
    </div>

    <div ref="scroller" class="docs-ai__body">
      <div class="docs-ai__inner">
        <div v-if="!messages.length" class="docs-ai__empty">
          <span class="docs-ai__avatar">
            <Bot :size="16" />
          </span>
          <div class="docs-ai__suggestions">
            <button
              v-for="suggestion in suggestions"
              :key="suggestion"
              type="button"
              class="docs-ai__chip"
              @click="send(suggestion)"
            >
              {{ suggestion }}
            </button>
          </div>
        </div>

        <div
          v-for="message in messages"
          :key="message.id"
          class="docs-ai__msg"
          :class="`is-${message.role}`"
        >
          <span v-if="message.role === 'assistant'" class="docs-ai__avatar">
            <Bot :size="13" />
          </span>
          <div class="docs-ai__bubble">{{ message.content }}</div>
        </div>
      </div>
    </div>

    <div class="docs-ai__foot">
      <form class="docs-ai__inner docs-ai__composer" @submit.prevent="send()">
        <textarea
          v-model="draft"
          class="docs-ai__input"
          rows="2"
          placeholder="向文档 AI 助手提问…"
          aria-label="向文档 AI 助手提问"
          @keydown="handleKeydown"
        />
        <div class="docs-ai__actions">
          <UiButton
            variant="primary"
            size="sm"
            type="submit"
            :disabled="!draft.trim()"
          >
            <ArrowUp :size="13" />
            发送
          </UiButton>
        </div>
      </form>
    </div>
  </div>
</template>

<style scoped>
.docs-ai {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  background: var(--surface);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.docs-ai__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 16px;
  border-bottom: 1px solid var(--border);
  color: var(--text-muted);
}

.docs-ai__title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.docs-ai__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 24px 24px 0;
  overflow-y: auto;
}

.docs-ai__inner {
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
}

.docs-ai__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  padding-top: 18vh;
}

.docs-ai__avatar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: var(--surface-hover);
  color: var(--text-muted);
}

.docs-ai__suggestions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}

.docs-ai__chip {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.docs-ai__chip:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.docs-ai__chip:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.docs-ai__msg {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-bottom: 14px;
}

.docs-ai__msg.is-user {
  justify-content: flex-end;
}

.docs-ai__bubble {
  max-width: min(88%, 640px);
  padding: 8px 11px;
  border-radius: 4px;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.docs-ai__msg.is-assistant .docs-ai__bubble {
  background: var(--bg);
  color: var(--text);
}

.docs-ai__msg.is-user .docs-ai__bubble {
  background: var(--solid-bg);
  color: var(--solid-text);
}

.docs-ai__foot {
  flex-shrink: 0;
  padding: 12px 24px 16px;
}

.docs-ai__composer {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  transition: border-color 150ms ease;
}

.docs-ai__composer:focus-within {
  border-color: var(--accent);
}

.docs-ai__input {
  display: block;
  width: 100%;
  box-sizing: border-box;
  min-height: 56px;
  max-height: 140px;
  padding: 10px 12px 0;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  outline: none;
  resize: none;
}

.docs-ai__input::placeholder {
  color: var(--text-subtle);
}

.docs-ai__actions {
  display: flex;
  justify-content: flex-end;
  padding: 4px 8px 8px;
}

@media (prefers-reduced-motion: reduce) {
  .docs-ai__chip,
  .docs-ai__composer {
    transition: none;
  }
}
</style>
