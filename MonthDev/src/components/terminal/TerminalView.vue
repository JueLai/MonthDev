<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Terminal, type ILink } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { ClipboardPaste, Copy, Eraser, RotateCcw, TextSelect } from 'lucide-vue-next'
import '@xterm/xterm/css/xterm.css'
import UiContextMenu from '../ui/UiContextMenu.vue'
import { SEPARATOR, type UiMenuEntry } from '../ui/contextMenu'
import { terminalStreamUrl } from '../../api/terminal'
import { isDark } from '../../utils/theme'

const props = withDefaults(
  defineProps<{
    sessionId: string
    /** 传空串表示独立终端（不隶属项目） */
    projectId?: string
    active: boolean
    locked?: boolean
    /** 只读会话（一次性命令记录）：始终禁止输入，也不提供重启 */
    readonly?: boolean
    autoFocus?: boolean
    fontSize?: number
  }>(),
  {
    locked: false,
    readonly: false,
    autoFocus: true,
    fontSize: 13,
  },
)

const emit = defineEmits<{
  (event: 'exit', code: number | null): void
  (event: 'restart'): void
}>()

const host = ref<HTMLDivElement | null>(null)
const status = ref<'connecting' | 'open' | 'exited' | 'closed'>('connecting')
/** 结束时的退出码；null 表示进程被中断或后端未回传 */
const exitCode = ref<number | null>(null)
/** 后端推送的 AI 占用状态：Agent 终端执行命令期间锁定输入 */
const remoteLocked = ref(false)
const aiLocked = computed(() => props.locked || props.readonly || remoteLocked.value)

/** 终端里是否有选中内容：决定顶部「复制」按钮是否可用 */
const hasSelection = ref(false)

/** 画布右键菜单（复制选中 / 粘贴 / 全选 / 清空） */
const canvasMenu = ref<{ x: number; y: number } | null>(null)

/** 已结束（正常退出或连接断开）：底部状态条代替整屏遮罩，保证输出可读 */
const finished = computed(() => status.value === 'exited' || status.value === 'closed')
const endTone = computed<'ok' | 'error' | 'muted'>(() => {
  if (status.value !== 'exited' || exitCode.value === null) return 'muted'
  return exitCode.value === 0 ? 'ok' : 'error'
})
const endLabel = computed(() => {
  if (status.value === 'closed') return '连接已断开'
  return props.readonly ? '命令已结束' : '进程已结束'
})
const endDetail = computed(() => {
  if (status.value !== 'exited') return ''
  return exitCode.value === null ? '无退出码' : `退出码 ${exitCode.value}`
})

const lightTheme = {
  background: '#f8f9fb',
  foreground: '#0f1115',
  cursor: '#0f1115',
  selectionBackground: 'rgba(37, 99, 235, 0.18)',
  black: '#16181d',
  red: '#b42318',
  green: '#12805c',
  yellow: '#b54708',
  blue: '#2563eb',
  magenta: '#a550a7',
  cyan: '#0b6e94',
  white: '#4a5160',
  brightBlack: '#6b7280',
  brightRed: '#d44c47',
  brightGreen: '#448361',
  brightYellow: '#b98a2e',
  brightBlue: '#337ea9',
  brightMagenta: '#9065b0',
  brightCyan: '#3c8d8a',
  brightWhite: '#0f1115',
}

const darkTheme = {
  background: '#14161a',
  foreground: '#e8eaee',
  cursor: '#e8eaee',
  selectionBackground: 'rgba(91, 141, 239, 0.3)',
  black: '#3b424d',
  red: '#f0736a',
  green: '#4cc38a',
  yellow: '#e0a45a',
  blue: '#5b8def',
  magenta: '#b48ef5',
  cyan: '#6cb6d9',
  white: '#c9d1dc',
  brightBlack: '#7f8794',
  brightRed: '#ff8f86',
  brightGreen: '#6ad6a4',
  brightYellow: '#f0b877',
  brightBlue: '#7aa5f5',
  brightMagenta: '#c9a6ff',
  brightCyan: '#8ecbe8',
  brightWhite: '#ffffff',
}

const theme = computed(() => (isDark.value ? darkTheme : lightTheme))

const BUSY_CLOSE_CODE = 4409
const MAX_ATTACH_RETRIES = 8
const ATTACH_RETRY_DELAY = 150

let term: Terminal | null = null
let fitAddon: FitAddon | null = null
let socket: WebSocket | null = null
let observer: ResizeObserver | null = null
let retryTimer: number | undefined
let retryCount = 0
let disposed = false
let frame = 0

function send(payload: unknown) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload))
}

function fit() {
  const element = host.value
  if (!element || !term || !fitAddon) return
  if (!element.clientWidth || !element.clientHeight) return
  fitAddon.fit()
  send({ type: 'resize', cols: term.cols, rows: term.rows })
}

function scheduleFit() {
  if (frame) cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    frame = 0
    fit()
  })
}

/** 写剪贴板：非安全上下文下 navigator.clipboard 不可用时退回临时 textarea */
async function writeClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.cssText = 'position:fixed;top:-1000px;opacity:0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    document.body.removeChild(area)
  }
}

/** 复制当前选中的输出；Ctrl+Shift+C 与面板顶部按钮共用 */
async function copySelection() {
  const text = term?.getSelection() ?? ''
  if (!text) return
  await writeClipboard(text)
}

/** 粘贴剪贴板内容：换行与 bracketed paste 由 xterm 的 paste 处理，再经 onData 送入 PTY */
async function pasteFromClipboard() {
  const instance = term
  if (!instance || aiLocked.value || instance.options.disableStdin) return
  try {
    const text = await navigator.clipboard.readText()
    if (text) instance.paste(text)
  } catch {
    // 剪贴板不可读（未授权或非安全上下文）时忽略
  }
}

/** Ctrl+Shift+C / Ctrl+Shift+V 负责复制粘贴，Ctrl+C 仍保持中断语义 */
function handleTerminalKey(event: KeyboardEvent): boolean {
  if (event.type !== 'keydown') return true
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey) return true
  const key = event.key.toLowerCase()
  if (key !== 'c' && key !== 'v') return true
  event.preventDefault()
  void (key === 'c' ? copySelection() : pasteFromClipboard())
  return false
}

const canvasItems = computed<UiMenuEntry[]>(() => [
  {
    key: 'copy',
    label: '复制选中',
    icon: Copy,
    disabled: !hasSelection.value,
  },
  {
    key: 'paste',
    label: '粘贴',
    icon: ClipboardPaste,
    disabled: aiLocked.value || status.value !== 'open',
  },
  SEPARATOR,
  { key: 'select-all', label: '全选', icon: TextSelect },
  { key: 'clear', label: '清空屏幕', icon: Eraser },
])

function openCanvasMenu(event: MouseEvent) {
  canvasMenu.value = { x: event.clientX, y: event.clientY }
}

/** 菜单动作：都作用于当前 xterm 实例，清空只清屏不清缓冲区历史以外的状态 */
function handleCanvasMenu(key: string) {
  const instance = term
  if (!instance) return
  if (key === 'copy') void copySelection()
  else if (key === 'paste') void pasteFromClipboard()
  else if (key === 'select-all') instance.selectAll()
  else if (key === 'clear') instance.clear()
  if (!aiLocked.value) instance.focus()
}

const URL_RE = /https?:\/\/[^\s"'`<>]+/g

/** 去掉 URL 末尾常见的标点，保留结尾的斜杠。 */
function trimUrl(url: string): string {
  return url.replace(/[),.;!?\]}>'"]+$/, '')
}

/** 终端里的 URL：Ctrl/Cmd + 点击在新标签页打开。 */
function registerLinks(instance: Terminal) {
  instance.registerLinkProvider({
    provideLinks(bufferLineNumber, callback) {
      const line = instance.buffer.active.getLine(bufferLineNumber - 1)
      if (!line) {
        callback(undefined)
        return
      }

      const text = line.translateToString(true)
      const links: ILink[] = []
      for (const match of text.matchAll(URL_RE)) {
        if (match.index === undefined) continue
        const url = trimUrl(match[0])
        if (!url) continue
        const start = match.index + 1
        links.push({
          text: url,
          range: {
            start: { x: start, y: bufferLineNumber },
            end: { x: start + url.length - 1, y: bufferLineNumber },
          },
          decorations: { underline: true, pointerCursor: true },
          activate(event, value) {
            if (!event.ctrlKey && !event.metaKey) return
            event.preventDefault()
            window.open(value, '_blank', 'noopener,noreferrer')
          },
        })
      }
      callback(links.length ? links : undefined)
    },
  })
}

function connect(instance: Terminal) {
  if (disposed) return
  socket = new WebSocket(terminalStreamUrl(props.projectId ?? '', props.sessionId))
  socket.binaryType = 'arraybuffer'

  socket.onopen = () => {
    retryCount = 0
    status.value = 'open'
    instance.options.disableStdin = aiLocked.value
    scheduleFit()
    if (props.autoFocus) instance.focus()
  }

  socket.onmessage = (event) => {
    if (typeof event.data === 'string') {
      try {
        const message = JSON.parse(event.data)
        if (message?.type === 'exit') {
          status.value = 'exited'
          exitCode.value = typeof message.code === 'number' ? message.code : null
          instance.options.disableStdin = true
          emit('exit', exitCode.value)
        } else if (message?.type === 'lock') {
          remoteLocked.value = Boolean(message.locked)
          instance.options.disableStdin = aiLocked.value || status.value !== 'open'
        }
      } catch {
        // 非 JSON 文本帧直接忽略
      }
      return
    }
    instance.write(new Uint8Array(event.data as ArrayBuffer))
  }

  socket.onclose = (event) => {
    socket = null
    remoteLocked.value = false
    if (disposed || status.value === 'exited') return
    // 切换显示方式（底部面板 / 终端模块）时旧连接可能尚未释放，稍后重试
    if (event.code === BUSY_CLOSE_CODE && retryCount < MAX_ATTACH_RETRIES) {
      retryCount += 1
      status.value = 'connecting'
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined
        if (!disposed && status.value === 'connecting') connect(instance)
      }, ATTACH_RETRY_DELAY)
      return
    }
    status.value = 'closed'
    instance.options.disableStdin = true
  }
}

onMounted(() => {
  const element = host.value
  if (!element) return

  const instance = new Terminal({
    fontFamily: "'JetBrains Mono', 'Cascadia Mono', Consolas, 'PingFang SC', monospace",
    fontSize: props.fontSize,
    lineHeight: 1.35,
    // xterm 自带的右键选词会和我们自己的菜单抢事件
    rightClickSelectsWord: false,
    cursorBlink: !props.readonly,
    // 行数给得宽一些：跑一次 git log 这类长输出时，前面的历史不被挤出自己的缓冲
    scrollback: 20000,
    theme: theme.value,
  })

  const addon = new FitAddon()
  instance.loadAddon(addon)
  instance.open(element)
  instance.onData((data) => send({ type: 'input', data }))
  instance.attachCustomKeyEventHandler(handleTerminalKey)
  instance.onSelectionChange(() => {
    hasSelection.value = Boolean(instance.getSelection())
  })
  registerLinks(instance)

  term = instance
  fitAddon = addon

  observer = new ResizeObserver(() => scheduleFit())
  observer.observe(element)

  connect(instance)
  scheduleFit()
})

watch(
  () => props.active,
  (value) => {
    if (!value) return
    scheduleFit()
    if (props.autoFocus) term?.focus()
  },
)

watch(
  aiLocked,
  (locked) => {
    if (!term) return
    term.options.disableStdin = locked || status.value !== 'open'
  },
)

watch(theme, (value) => {
  if (term) term.options.theme = value
})

onBeforeUnmount(() => {
  disposed = true
  if (frame) cancelAnimationFrame(frame)
  if (retryTimer !== undefined) {
    window.clearTimeout(retryTimer)
    retryTimer = undefined
  }
  observer?.disconnect()
  observer = null
  if (socket) {
    socket.onopen = null
    socket.onmessage = null
    socket.onclose = null
    socket.close()
    socket = null
  }
  term?.dispose()
  term = null
  fitAddon = null
})
</script>

<template>
  <div
    class="terminal-pane"
    :class="{ 'has-status': finished }"
    :style="{ background: theme.background }"
  >
    <div
      ref="host"
      class="terminal-pane__host"
      @contextmenu.prevent="openCanvasMenu"
    />
    <div class="terminal-pane__tools">
      <button
        type="button"
        class="terminal-pane__tool"
        :disabled="!hasSelection"
        title="复制选中内容（Ctrl+Shift+C）"
        @click="copySelection"
      >
        <Copy :size="12" />
        复制
      </button>
      <button
        type="button"
        class="terminal-pane__tool"
        :disabled="aiLocked"
        title="粘贴（Ctrl+Shift+V）"
        @click="pasteFromClipboard"
      >
        <ClipboardPaste :size="12" />
        粘贴
      </button>
    </div>
    <div v-if="aiLocked" class="terminal-pane__lock">
      {{ readonly ? '只读 · Agent 命令记录' : 'AI 执行中 · 终端只读' }}
    </div>
    <div v-if="finished" class="terminal-pane__status" :class="`is-${endTone}`">
      <span class="terminal-pane__dot" aria-hidden="true" />
      <span class="terminal-pane__status-label">{{ endLabel }}</span>
      <span v-if="endDetail" class="terminal-pane__status-detail">{{ endDetail }}</span>
      <button
        v-if="!readonly"
        class="terminal-pane__action"
        type="button"
        @click="emit('restart')"
      >
        <RotateCcw :size="12" />
        重启终端
      </button>
    </div>
    <UiContextMenu
      :visible="Boolean(canvasMenu)"
      :x="canvasMenu?.x ?? 0"
      :y="canvasMenu?.y ?? 0"
      :items="canvasItems"
      @select="handleCanvasMenu"
      @close="canvasMenu = null"
    />
  </div>
</template>

<style scoped>
.terminal-pane {
  position: relative;
  flex: 1;
  min-height: 0;
  background: var(--surface-muted);
}

.terminal-pane__host {
  position: absolute;
  inset: 8px 12px 10px;
}

/* 底部状态条占位后给输出留出空间，避免遮住最后几行 */
.terminal-pane.has-status .terminal-pane__host {
  bottom: 44px;
}

/* 右上角的复制 / 粘贴入口：平时隐藏，鼠标移入或键盘聚焦时出现 */
.terminal-pane__tools {
  position: absolute;
  top: 34px;
  right: 14px;
  z-index: 5;
  display: flex;
  gap: 4px;
  opacity: 0;
  transition: opacity 150ms ease;
}

.terminal-pane:hover .terminal-pane__tools,
.terminal-pane__tools:focus-within {
  opacity: 1;
}

.terminal-pane__tool {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.terminal-pane__tool:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.terminal-pane__tool:disabled {
  opacity: 0.45;
  cursor: default;
}

.terminal-pane__lock {
  position: absolute;
  top: 8px;
  right: 14px;
  z-index: 5;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text-muted);
  font-size: 11px;
  pointer-events: none;
}

.terminal-pane__status {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 12px;
  border-top: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-muted);
  font-size: 12px;
}

.terminal-pane__dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-disabled);
}

.terminal-pane__status.is-ok .terminal-pane__dot {
  background: var(--success, #2f9e44);
}

.terminal-pane__status.is-error .terminal-pane__dot {
  background: var(--danger);
}

.terminal-pane__status.is-error .terminal-pane__status-detail {
  color: var(--danger);
}

.terminal-pane__status-label {
  flex: none;
  color: var(--text);
  font-weight: 500;
}

.terminal-pane__status-detail {
  min-width: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-pane__action {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  margin-left: auto;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.terminal-pane__action:hover {
  background: var(--surface-hover);
}
</style>
