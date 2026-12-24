<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ChevronDown,
  Columns2,
  Eraser,
  Maximize2,
  Plus,
  Rows2,
  Server,
  SquareTerminal,
  X,
} from 'lucide-vue-next'
import TerminalSplitView from './TerminalSplitView.vue'
import type { TerminalSession } from '../../api/terminal'
import { getErrorMessage } from '../../api/client'
import { useTerminalStore, type TerminalSplitDirection } from '../../stores/terminal'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  projectId: string
  height: number
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'expand'): void
  (e: 'update:height', value: number): void
}>()

const store = useTerminalStore()
const toast = useToastStore()

const MIN_HEIGHT = 140
const MAX_RATIO = 0.72
const KEYBOARD_STEP = 16

const resizing = ref(false)
const splitMenu = ref<{ x: number; y: number } | null>(null)
let stopResize: (() => void) | null = null

function maxHeight() {
  return Math.max(MIN_HEIGHT, Math.round(window.innerHeight * MAX_RATIO))
}

function clampHeight(value: number) {
  return Math.min(maxHeight(), Math.max(MIN_HEIGHT, value))
}

async function openInitialSession(id: string) {
  if (!id) return
  try {
    await store.ensureLoaded(id)
  } catch (error) {
    toast.error(getErrorMessage(error))
    return
  }
  if (store.sessions.length) return
  try {
    await store.create(id)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function handleCreate() {
  if (!props.projectId) return
  try {
    await store.create(props.projectId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function handleClose(sessionId: string) {
  if (!props.projectId) return
  try {
    await store.close(props.projectId, sessionId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

/** 兜底清理：自动回收漏掉的 Agent 终端可以一键关掉 */
async function handleCloseAgentSessions() {
  if (!props.projectId) return
  const closed = await store.closeAgentSessions(props.projectId)
  if (closed) toast.success(`已关闭 ${closed} 个 Agent 终端`)
}

function closeSplitMenu() {
  splitMenu.value = null
}

function openSplitMenu(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  splitMenu.value = {
    x: Math.min(rect.right - 132, window.innerWidth - 148),
    y: rect.bottom + 4,
  }
}

async function runSplit(direction: TerminalSplitDirection) {
  closeSplitMenu()
  if (!props.projectId || !store.sessions.length) return
  try {
    await store.splitActive(props.projectId, direction)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

const agentSessionCount = computed(
  () => store.sessions.filter((item) => item.owner === 'agent').length,
)

function treePrefix(index: number, total: number) {
  if (total <= 1) return ''
  if (index === 0) return '┌'
  if (index === total - 1) return '└'
  return '├'
}

const sessionGroups = computed(() => {
  const byId = new Map(store.sessions.map((session) => [session.id, session]))
  const groups = store.groups
    .map((group) => ({
      id: group.id,
      items: group.sessionIds
        .map((id) => byId.get(id))
        .filter((item): item is TerminalSession => Boolean(item)),
    }))
    .filter((group) => group.items.length)

  if (groups.length) return groups
  return store.sessions.map((session) => ({
    id: `single-${session.id}`,
    items: [session],
  }))
})

function startResize(event: PointerEvent) {
  if (event.button !== 0) return
  event.preventDefault()

  const startY = event.clientY
  const startHeight = props.height
  resizing.value = true
  document.body.classList.add('is-resizing-row')

  function handleMove(moveEvent: PointerEvent) {
    emit('update:height', clampHeight(startHeight + (startY - moveEvent.clientY)))
  }

  function stop() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stop)
    resizing.value = false
    document.body.classList.remove('is-resizing-row')
    stopResize = null
  }

  stopResize = stop
  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stop)
}

function handleResizeKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  event.preventDefault()
  const delta = event.key === 'ArrowUp' ? KEYBOARD_STEP : -KEYBOARD_STEP
  emit('update:height', clampHeight(props.height + delta))
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeSplitMenu()
}

watch(
  () => props.projectId,
  (id) => {
    void openInitialSession(id)
  },
  { immediate: true },
)

onMounted(() => {
  window.addEventListener('click', closeSplitMenu)
  window.addEventListener('resize', closeSplitMenu)
  window.addEventListener('keydown', handleGlobalKeydown)
  store.startSync()
})

onBeforeUnmount(() => {
  store.stopSync()
  stopResize?.()
  window.removeEventListener('click', closeSplitMenu)
  window.removeEventListener('resize', closeSplitMenu)
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <section
    class="terminal-panel"
    :class="{ 'is-resizing': resizing }"
    :style="{ height: `${height}px` }"
    aria-label="底部终端面板"
  >
    <div
      class="terminal-panel__resizer"
      role="separator"
      aria-orientation="horizontal"
      aria-label="调整终端面板高度"
      :aria-valuenow="height"
      tabindex="0"
      @pointerdown.prevent="startResize"
      @keydown="handleResizeKey"
    />
    <header class="terminal-panel__bar">
      <span class="terminal-panel__title">
        <SquareTerminal :size="13" />
        终端
      </span>
      <div class="terminal-panel__actions">
        <div class="terminal-panel__split">
          <button
            type="button"
            class="terminal-panel__icon"
            title="拆分终端（向右）"
            aria-label="拆分终端"
            :disabled="!store.sessions.length || store.creating"
            @click="runSplit('row')"
          >
            <Columns2 :size="16" />
          </button>
          <button
            type="button"
            class="terminal-panel__icon terminal-panel__icon--caret"
            title="拆分选项"
            aria-label="拆分选项"
            :disabled="!store.sessions.length || store.creating"
            @click.stop="openSplitMenu"
          >
            <ChevronDown :size="13" />
          </button>
        </div>
        <button
          type="button"
          class="terminal-panel__icon"
          title="新建终端"
          aria-label="新建终端"
          :disabled="store.creating"
          @click="handleCreate"
        >
          <Plus :size="16" />
        </button>
        <button
          v-if="agentSessionCount"
          type="button"
          class="terminal-panel__icon"
          title="关闭全部 Agent 终端"
          aria-label="关闭全部 Agent 终端"
          @click="handleCloseAgentSessions"
        >
          <Eraser :size="15" />
        </button>
        <span class="terminal-panel__divider" aria-hidden="true" />
        <button
          type="button"
          class="terminal-panel__icon"
          title="在终端模块中打开"
          aria-label="在终端模块中打开"
          @click="emit('expand')"
        >
          <Maximize2 :size="16" />
        </button>
        <button
          type="button"
          class="terminal-panel__icon"
          title="关闭终端面板"
          aria-label="关闭终端面板"
          @click="emit('close')"
        >
          <X :size="16" />
        </button>
      </div>
    </header>

    <div class="terminal-panel__body">
      <div class="terminal-panel__main">
        <div v-if="store.loading && !store.sessions.length" class="terminal-panel__hint">
          加载中…
        </div>
        <div v-else-if="!store.sessions.length" class="terminal-panel__hint">
          <SquareTerminal :size="20" />
          <p class="terminal-panel__hint-text">还没有终端会话</p>
          <button
            type="button"
            class="terminal-panel__hint-action"
            :disabled="store.creating"
            @click="handleCreate"
          >
            新建终端
          </button>
        </div>
        <TerminalSplitView v-else :project-id="projectId" />
      </div>

      <aside v-if="store.sessions.length" class="terminal-panel__list" aria-label="终端列表">
        <div v-for="group in sessionGroups" :key="group.id" class="terminal-panel__group">
          <div
            v-for="(item, index) in group.items"
            :key="item.id"
            class="terminal-panel__item"
            :class="{ 'is-active': item.id === store.activeId }"
            role="button"
            tabindex="0"
            @click="store.setActive(item.id)"
            @keydown.enter.prevent="store.setActive(item.id)"
          >
            <span
              v-if="group.items.length > 1"
              class="terminal-panel__tree"
              aria-hidden="true"
            >
              {{ treePrefix(index, group.items.length) }}
            </span>
            <Server v-if="item.kind === 'ssh'" :size="13" class="terminal-panel__item-icon" />
            <SquareTerminal v-else :size="13" class="terminal-panel__item-icon" />
            <span class="terminal-panel__item-label">{{ store.label(item) }}</span>
            <span v-if="item.owner === 'agent'" class="terminal-panel__agent">Agent</span>
            <button
              type="button"
              class="terminal-panel__item-close"
              title="关闭终端"
              @click.stop="handleClose(item.id)"
            >
              <X :size="12" />
            </button>
          </div>
        </div>
      </aside>
    </div>

    <Teleport to="body">
      <div
        v-if="splitMenu"
        class="terminal-split-menu"
        role="menu"
        :style="{ left: `${splitMenu.x}px`, top: `${splitMenu.y}px` }"
        @click.stop
        @contextmenu.prevent
      >
        <button
          type="button"
          class="terminal-split-menu__item"
          role="menuitem"
          @click="runSplit('row')"
        >
          <Columns2 :size="13" />
          向右拆分
        </button>
        <button
          type="button"
          class="terminal-split-menu__item"
          role="menuitem"
          @click="runSplit('column')"
        >
          <Rows2 :size="13" />
          向下拆分
        </button>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.terminal-panel {
  position: relative;
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  min-height: 140px;
  max-height: 72vh;
  border-top: 1px solid var(--border);
  background: var(--surface);
}

.terminal-panel__resizer {
  position: absolute;
  top: -4px;
  right: 0;
  left: 0;
  z-index: 6;
  height: 8px;
  cursor: row-resize;
  touch-action: none;
}

.terminal-panel__resizer::after {
  content: '';
  position: absolute;
  top: 3px;
  right: 0;
  left: 0;
  height: 1px;
  background: transparent;
  transition: background-color 150ms ease;
  pointer-events: none;
}

.terminal-panel__resizer:hover::after,
.terminal-panel__resizer:focus-visible::after,
.terminal-panel.is-resizing .terminal-panel__resizer::after {
  background: var(--accent);
}

.terminal-panel__resizer:focus-visible {
  outline: none;
}

.terminal-panel__bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 8px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.terminal-panel__title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  padding: 0 4px;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.terminal-panel__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

.terminal-panel__split {
  display: flex;
  align-items: center;
  gap: 0;
}

.terminal-panel__divider {
  flex-shrink: 0;
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--border);
}

.terminal-panel__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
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

.terminal-panel__icon--caret {
  width: 18px;
}

.terminal-panel__icon:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.terminal-panel__icon:disabled {
  opacity: 0.4;
  cursor: default;
}

.terminal-panel__icon:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.terminal-panel__body {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background: var(--surface);
}

.terminal-panel__main {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.terminal-panel__list {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  gap: 1px;
  width: 156px;
  padding: 4px;
  overflow-y: auto;
  border-left: 1px solid var(--border);
  background: var(--bg);
}

.terminal-panel__group {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.terminal-panel__item {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 26px;
  padding: 0 4px 0 8px;
  border-radius: 4px;
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.terminal-panel__item:hover {
  background: var(--surface-hover);
}

.terminal-panel__item.is-active {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.terminal-panel__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.terminal-panel__tree {
  flex-shrink: 0;
  width: 10px;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1;
}

.terminal-panel__item-icon {
  flex-shrink: 0;
}

.terminal-panel__item-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-panel__agent {
  flex-shrink: 0;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 9px;
  font-weight: 500;
  line-height: 14px;
}

.terminal-panel__item-close {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0;
  transition:
    background-color 120ms ease,
    opacity 120ms ease;
}

.terminal-panel__item:hover .terminal-panel__item-close,
.terminal-panel__item:focus-within .terminal-panel__item-close {
  opacity: 1;
}

.terminal-panel__item-close:hover {
  background: var(--surface-active);
}

.terminal-panel__hint {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-muted);
  font-size: 13px;
}

.terminal-panel__hint-text {
  margin: 0;
}

.terminal-panel__hint-action {
  height: 26px;
  padding: 0 12px;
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

.terminal-panel__hint-action:hover:not(:disabled) {
  background: var(--surface-hover);
}

.terminal-panel__hint-action:disabled {
  opacity: 0.5;
  cursor: default;
}

.terminal-split-menu {
  position: fixed;
  z-index: 200;
  min-width: 132px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.terminal-split-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.terminal-split-menu__item:hover {
  background: var(--surface-hover);
}

.terminal-split-menu__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .terminal-panel__resizer::after,
  .terminal-panel__icon,
  .terminal-panel__item,
  .terminal-panel__item-close,
  .terminal-panel__hint-action {
    transition: none;
  }
}
</style>
