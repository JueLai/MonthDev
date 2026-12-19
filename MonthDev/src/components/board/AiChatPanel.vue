<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowUp, Bot } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import { seedMessages, type ChatMessage } from '../../mock/board'

const messages = ref<ChatMessage[]>([...seedMessages])
const draft = ref('')
const replying = ref(false)
const scroller = ref<HTMLElement | null>(null)
const suggestions = ['给出今日优先事项', '本周 Token 消耗趋势']

let nextId = seedMessages.length + 1
let replyTimer: number | undefined

function buildReply(text: string) {
  if (/消耗|token|曲线/i.test(text)) {
    return '近 7 天累计消耗 7.93M tokens，较上周上升 4.8%。周四达到峰值 1.40M，主要来自代码审查 Agent 的批量任务；今天截至当前为 0.83M。建议把批量审查拆成小批次，峰值会更平缓。'
  }
  if (/项目|活跃|排名/i.test(text)) {
    return '当前有 4 个活跃项目：MonthDev（今日 412k tokens）、DataPipeline（224k）、DesignSystem（118k）、DocsSite（76k）。MonthDev 近 24 小时有 12 次提交，是今天的主要工作重心。'
  }
  if (/待办|任务|优先/i.test(text)) {
    return '你有 5 项未完成待办，其中「修复文件树拖拽后排序错乱」和「复盘代码审查 Agent 的误报」已逾期。建议先处理第一项，它直接影响项目主流程；第二项可以放到今天的复盘时段。'
  }
  return '收到。我会结合看板数据帮你分析。你可以问我：本周 Token 消耗趋势、Agent 消耗排名，或待办任务的优先级建议。'
}

async function scrollToBottom() {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}

function send(text?: string) {
  const content = (text ?? draft.value).trim()
  if (!content || replying.value) return

  messages.value.push({ id: nextId++, role: 'user', content })
  draft.value = ''
  replying.value = true
  scrollToBottom()

  replyTimer = window.setTimeout(() => {
    messages.value.push({ id: nextId++, role: 'assistant', content: buildReply(content) })
    replying.value = false
    scrollToBottom()
  }, 700)
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    send()
  }
}

watch(() => messages.value.length, scrollToBottom)

onMounted(scrollToBottom)

onBeforeUnmount(() => {
  if (replyTimer) window.clearTimeout(replyTimer)
})
</script>

<template>
  <div class="chat">
    <div ref="scroller" class="chat__body">
      <div
        v-for="message in messages"
        :key="message.id"
        class="chat__msg"
        :class="`is-${message.role}`"
      >
        <span v-if="message.role === 'assistant'" class="chat__avatar">
          <Bot :size="13" />
        </span>
        <div class="chat__bubble">{{ message.content }}</div>
      </div>

      <div v-if="replying" class="chat__msg is-assistant">
        <span class="chat__avatar">
          <Bot :size="13" />
        </span>
        <div class="chat__typing">正在思考…</div>
      </div>
    </div>

    <div v-if="messages.length <= seedMessages.length" class="chat__suggestions">
      <button
        v-for="suggestion in suggestions"
        :key="suggestion"
        type="button"
        class="chat__chip"
        @click="send(suggestion)"
      >
        {{ suggestion }}
      </button>
    </div>

    <form class="chat__composer" @submit.prevent="send()">
      <textarea
        v-model="draft"
        class="chat__input"
        rows="2"
        placeholder="向 AI 助手提问…"
        aria-label="向 AI 助手提问"
        @keydown="handleKeydown"
      />
      <div class="chat__foot">
        <span class="chat__hint">Enter 发送 · Shift + Enter 换行</span>
        <UiButton variant="primary" size="sm" type="submit" :disabled="!draft.trim() || replying">
          <ArrowUp :size="13" />
          发送
        </UiButton>
      </div>
    </form>
  </div>
</template>

<style scoped>
.chat {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.chat__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding-right: 4px;
  overflow-y: auto;
  scrollbar-width: none;
}

.chat__body::-webkit-scrollbar {
  display: none;
}

.chat__msg {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}

.chat__msg:first-child {
  margin-top: auto;
}

.chat__msg.is-user {
  justify-content: flex-end;
}

.chat__avatar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-top: 1px;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text-muted);
}

.chat__bubble {
  max-width: min(88%, 640px);
  padding: 8px 11px;
  border-radius: 4px;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.chat__msg.is-assistant .chat__bubble {
  background: var(--bg);
  color: var(--text);
}

.chat__msg.is-user .chat__bubble {
  background: var(--solid-bg);
  color: var(--solid-text);
}

.chat__typing {
  padding: 8px 11px;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.chat__suggestions {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 10px;
}

.chat__chip {
  padding: 3px 8px;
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

.chat__chip:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.chat__chip:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.chat__composer {
  flex-shrink: 0;
  margin-top: 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  transition: border-color 150ms ease;
}

.chat__composer:focus-within {
  border-color: var(--accent);
}

.chat__input {
  display: block;
  width: 100%;
  box-sizing: border-box;
  min-height: 52px;
  max-height: 110px;
  padding: 8px 10px 0;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  outline: none;
  resize: none;
}

.chat__input::placeholder {
  color: var(--text-subtle);
}

.chat__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 6px 6px 10px;
}

.chat__hint {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-height: 780px) {
  .chat__suggestions {
    display: none;
  }

  .chat__composer {
    margin-top: 6px;
  }

  .chat__input {
    min-height: 36px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .chat__chip,
  .chat__composer {
    transition: none;
  }
}
</style>
