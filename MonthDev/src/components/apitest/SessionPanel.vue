<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowDownLeft,
  ArrowUpRight,
  CircleAlert,
  Eraser,
  Info,
  PlugZap,
  Send,
  Square,
} from 'lucide-vue-next'
import {
  closeSession,
  createSession,
  sessionStreamUrl,
  type ApiRequest,
  type SessionEvent,
} from '../../api/apiTests'
import { getErrorMessage } from '../../api/client'
import UiButton from '../ui/UiButton.vue'
import UiInput from '../ui/UiInput.vue'

const props = defineProps<{
  projectId: string
  collectionName: string
  request: ApiRequest
}>()

type State = 'idle' | 'connecting' | 'running' | 'closed'

const state = ref<State>('idle')
const events = ref<SessionEvent[]>([])
const message = ref('')
const error = ref('')
const list = ref<HTMLElement | null>(null)
const stick = ref(true)
let socket: WebSocket | null = null
let sessionId = ''

const stateText = computed(() => {
  if (state.value === 'connecting') return '连接中'
  if (state.value === 'running') return '已连接'
  if (state.value === 'closed') return '已关闭'
  return '未连接'
})

const canSend = computed(() => state.value === 'running' && props.request.protocol === 'ws')

function timeText(ts: number) {
  const date = new Date(ts)
  const pad = (value: number, size = 2) => String(value).padStart(size, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

function kindText(event: SessionEvent) {
  if (event.kind === 'open') return '连接'
  if (event.kind === 'close') return '关闭'
  if (event.kind === 'error') return '错误'
  if (event.kind === 'assert') return '断言'
  return event.direction === 'out' ? '发送' : '收到'
}

function iconOf(event: SessionEvent) {
  if (event.kind === 'message') {
    return event.direction === 'out' ? ArrowUpRight : ArrowDownLeft
  }
  if (event.kind === 'error') return CircleAlert
  return Info
}

function onScroll() {
  const el = list.value
  if (!el) return
  stick.value = el.scrollHeight - el.scrollTop - el.clientHeight < 24
}

function scrollToEnd(force = false) {
  nextTick(() => {
    const el = list.value
    if (!el) return
    if (force || stick.value) el.scrollTop = el.scrollHeight
  })
}

watch(
  () => events.value.length,
  () => scrollToEnd(),
)

async function connect() {
  if (state.value === 'connecting' || state.value === 'running') return
  error.value = ''
  events.value = []
  stick.value = true
  state.value = 'connecting'
  try {
    const created = await createSession(props.projectId, props.collectionName, props.request)
    sessionId = created.id
    socket = new WebSocket(sessionStreamUrl(props.projectId, created.id))
    socket.onopen = () => {
      state.value = 'running'
    }
    socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data as string) as SessionEvent
        events.value = [...events.value, payload]
        if (payload.kind === 'close') state.value = 'closed'
      } catch {
        // 非 JSON 消息忽略
      }
    }
    socket.onerror = () => {
      error.value = '会话连接失败'
      state.value = 'closed'
    }
    socket.onclose = () => {
      if (state.value !== 'closed') state.value = 'closed'
      socket = null
    }
  } catch (err) {
    error.value = getErrorMessage(err)
    state.value = 'closed'
  }
}

async function disconnect() {
  const current = sessionId
  sessionId = ''
  if (socket) {
    socket.onclose = null
    socket.close()
    socket = null
  }
  if (current) {
    try {
      await closeSession(props.projectId, current)
    } catch {
      // 会话可能已结束
    }
  }
  if (state.value !== 'idle') state.value = 'closed'
}

function send() {
  const text = message.value
  if (!socket || !canSend.value || !text) return
  socket.send(JSON.stringify({ type: 'send', data: text }))
  message.value = ''
}

function reset() {
  events.value = []
  stick.value = true
  scrollToEnd(true)
}

watch(
  () => props.request.id,
  () => {
    disconnect()
    events.value = []
    state.value = 'idle'
  },
)

onBeforeUnmount(() => {
  disconnect()
})

defineExpose({ connect, disconnect })
</script>

<template>
  <div class="session">
    <header class="session__bar">
      <span class="session__state" :class="`is-${state}`">
        <span class="session__dot" />
        {{ stateText }}
      </span>
      <span class="session__protocol">{{ request.protocol === 'ws' ? 'WebSocket' : 'SSE' }}</span>

      <div class="session__actions">
        <template v-if="canSend">
          <UiInput v-model="message" class="session__input" placeholder="发送内容" @keyup.enter="send" />
          <UiButton size="sm" :disabled="!message" @click="send">
            <Send :size="12" />
            发送
          </UiButton>
        </template>
        <UiButton
          v-if="state === 'idle' || state === 'closed'"
          size="sm"
          variant="primary"
          @click="connect"
        >
          <PlugZap :size="12" />
          连接
        </UiButton>
        <UiButton v-else-if="state === 'connecting'" size="sm" disabled>连接中</UiButton>
        <UiButton v-else size="sm" @click="disconnect">
          <Square :size="12" />
          断开
        </UiButton>
        <UiButton size="sm" variant="ghost" title="清空" @click="reset">
          <Eraser :size="12" />
        </UiButton>
      </div>
    </header>

    <div v-if="error" class="session__error">{{ error }}</div>

    <div ref="list" class="session__list" @scroll="onScroll">
      <div v-if="!events.length" class="session__empty">连接后在这里查看消息</div>
      <div
        v-for="event in events"
        :key="event.seq"
        class="session__event"
        :class="[`is-${event.direction}`, { 'is-assert-fail': event.kind === 'assert' && event.ok === false }]"
      >
        <component :is="iconOf(event)" class="session__icon" :size="13" />
        <span class="session__kind">{{ kindText(event) }}</span>
        <span class="session__time">{{ timeText(event.ts) }}</span>
        <span v-if="event.event" class="session__badge">{{ event.event }}</span>
        <span v-if="event.size !== undefined" class="session__size">{{ event.size }} B</span>
        <span v-if="event.kind === 'assert'" class="session__assert">
          {{ event.label }}
          <span class="session__assert-detail">
            {{ event.ok ? event.actual : `期望 ${event.expected}，实际 ${event.actual}` }}
          </span>
        </span>
        <pre v-else class="session__text">{{ event.text }}</pre>
      </div>
    </div>
  </div>
</template>

<style scoped>
.session {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.session__bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  height: 36px;
  padding: 0 14px;
  border-bottom: 1px solid var(--border);
}

.session__state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-muted);
  font-size: 12px;
}

.session__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--border-strong);
}

.session__state.is-connecting .session__dot {
  background: var(--warning);
}

.session__state.is-running .session__dot {
  background: var(--success);
}

.session__state.is-closed .session__dot {
  background: var(--danger);
}

.session__protocol {
  color: var(--text-subtle);
  font-size: 11.5px;
}

.session__actions {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  min-width: 0;
}

.session__input {
  flex: 1;
  max-width: 320px;
}

.session__error {
  flex-shrink: 0;
  margin: 10px 14px 0;
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12.5px;
}

.session__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px 0;
}

.session__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  min-height: 80px;
  color: var(--text-subtle);
  font-size: 13px;
}

.session__event {
  display: flex;
  align-items: baseline;
  gap: 7px;
  padding: 4px 14px;
  font-size: 12px;
}

.session__event.is-out {
  color: var(--info);
}

.session__event.is-in {
  color: var(--text);
}

.session__event.is-system {
  color: var(--text-muted);
}

.session__event.is-assert-fail {
  background: var(--danger-soft);
  color: var(--danger);
}

.session__icon {
  flex-shrink: 0;
  align-self: center;
}

.session__kind {
  flex-shrink: 0;
  font-weight: 500;
}

.session__time {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
}

.session__badge,
.session__size {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 10.5px;
}

.session__text {
  flex: 1;
  min-width: 0;
  margin: 0;
  color: inherit;
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}

.session__assert {
  flex: 1;
  min-width: 0;
}

.session__assert-detail {
  margin-left: 8px;
  color: var(--text-muted);
  word-break: break-all;
}
</style>
