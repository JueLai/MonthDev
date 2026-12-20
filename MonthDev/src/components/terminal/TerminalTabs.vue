<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronDown, ListTree, Server, SquareTerminal, X } from 'lucide-vue-next'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import { getErrorMessage } from '../../api/client'
import { useTerminalStore } from '../../stores/terminal'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  projectId: string
}>()

const store = useTerminalStore()
const toast = useToastStore()

const scroller = ref<HTMLElement | null>(null)
const moreButton = ref<HTMLElement | null>(null)
const canScrollLeft = ref(false)
const canScrollRight = ref(false)
const overflowMenu = ref<{ top: number; right: number } | null>(null)
const contextMenu = ref<{ x: number; y: number; sessionId: string } | null>(null)
let resizeObserver: ResizeObserver | null = null

const hasExited = computed(() => store.sessions.some((item) => item.state === 'exited'))
const hasAgent = computed(() => store.sessions.some((item) => item.owner === 'agent'))

function updateScrollState() {
  const el = scroller.value
  if (!el) return
  const max = el.scrollWidth - el.clientWidth
  canScrollLeft.value = max > 1 && el.scrollLeft > 1
  canScrollRight.value = max > 1 && el.scrollLeft < max - 1
}

/** 滚轮纵向滚动转换为标签栏横向滚动 */
function handleWheel(event: WheelEvent) {
  const el = scroller.value
  if (!el) return
  if (el.scrollWidth <= el.clientWidth + 1) return
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
  event.preventDefault()
  el.scrollLeft += event.deltaY
}

/** 激活标签超出可见区域时自动滚入视野 */
function scrollActiveIntoView() {
  const el = scroller.value
  if (!el) return
  const active = el.querySelector<HTMLElement>('.terminal-tabs__tab.is-active')
  if (!active) {
    updateScrollState()
    return
  }
  const box = el.getBoundingClientRect()
  const tab = active.getBoundingClientRect()
  if (tab.left < box.left) el.scrollLeft -= box.left - tab.left + 8
  else if (tab.right > box.right) el.scrollLeft += tab.right - box.right + 8
  updateScrollState()
}

function closeMenus() {
  overflowMenu.value = null
  contextMenu.value = null
}

function handleScroll() {
  updateScrollState()
  closeMenus()
}

function toggleOverflowMenu() {
  contextMenu.value = null
  if (overflowMenu.value) {
    overflowMenu.value = null
    return
  }
  const rect = moreButton.value?.getBoundingClientRect()
  if (!rect) return
  overflowMenu.value = {
    top: rect.bottom + 4,
    right: Math.max(8, window.innerWidth - rect.right),
  }
}

function openContextMenu(event: MouseEvent, sessionId: string) {
  event.preventDefault()
  overflowMenu.value = null
  contextMenu.value = {
    x: Math.min(event.clientX, window.innerWidth - 180),
    y: Math.min(event.clientY, window.innerHeight - 180),
    sessionId,
  }
}

function selectSession(sessionId: string) {
  store.setActive(sessionId)
  closeMenus()
}

async function handleClose(sessionId: string) {
  closeMenus()
  try {
    await store.close(props.projectId, sessionId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

type BatchKind = 'others' | 'exited' | 'agent'

const BATCH_TITLES: Record<BatchKind, string> = {
  others: '关闭其他终端',
  exited: '关闭已退出终端',
  agent: '关闭 Agent 终端',
}

const pendingBatch = ref<{ kind: BatchKind; ids: string[] } | null>(null)
const batchBusy = ref(false)
const confirmOpen = computed({
  get: () => pendingBatch.value !== null,
  set: (value: boolean) => {
    if (!value) pendingBatch.value = null
  },
})

function batchTargets(kind: BatchKind, keepId: string): string[] {
  if (kind === 'others') {
    return store.sessions.filter((item) => item.id !== keepId).map((item) => item.id)
  }
  if (kind === 'exited') {
    return store.sessions.filter((item) => item.state === 'exited').map((item) => item.id)
  }
  return store.sessions.filter((item) => item.owner === 'agent').map((item) => item.id)
}

function requestBatchClose(kind: BatchKind, keepId = store.activeId) {
  closeMenus()
  const ids = batchTargets(kind, keepId)
  if (!ids.length) {
    const emptyText =
      kind === 'others' ? '没有其他终端可关闭' : kind === 'exited' ? '没有已退出的终端' : '没有 Agent 终端'
    toast.info(emptyText)
    return
  }
  pendingBatch.value = { kind, ids }
}

async function confirmBatchClose() {
  const batch = pendingBatch.value
  if (!batch) return
  batchBusy.value = true
  let failed = 0
  for (const id of batch.ids) {
    try {
      await store.close(props.projectId, id)
    } catch {
      failed += 1
    }
  }
  batchBusy.value = false
  pendingBatch.value = null
  if (failed) toast.error(`有 ${failed} 个终端关闭失败`)
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeMenus()
}

function handleWindowResize() {
  closeMenus()
  updateScrollState()
}

watch(
  () => store.activeId,
  () => void nextTick(scrollActiveIntoView),
)

watch(
  () => store.sessions.length,
  () =>
    void nextTick(() => {
      updateScrollState()
      scrollActiveIntoView()
    }),
)

onMounted(() => {
  void nextTick(() => {
    updateScrollState()
    scrollActiveIntoView()
  })
  if (scroller.value) {
    resizeObserver = new ResizeObserver(() => updateScrollState())
    resizeObserver.observe(scroller.value)
  }
  window.addEventListener('click', closeMenus)
  window.addEventListener('resize', handleWindowResize)
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  window.removeEventListener('click', closeMenus)
  window.removeEventListener('resize', handleWindowResize)
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <div class="terminal-tabs-wrap">
    <div
      class="terminal-tabs-scroll"
      :class="{ 'is-scroll-left': canScrollLeft, 'is-scroll-right': canScrollRight }"
    >
      <div
        ref="scroller"
        class="terminal-tabs"
        role="tablist"
        aria-label="终端会话"
        @wheel="handleWheel"
        @scroll="handleScroll"
      >
        <div
          v-for="tab in store.sessions"
          :key="tab.id"
          class="terminal-tabs__tab"
          :class="{ 'is-active': tab.id === store.activeId, 'is-exited': tab.state === 'exited' }"
          role="tab"
          :aria-selected="tab.id === store.activeId"
          :title="tab.kind === 'ssh' ? tab.title : `/${tab.cwd}`"
          tabindex="0"
          @click="store.setActive(tab.id)"
          @keydown.enter.prevent="store.setActive(tab.id)"
          @contextmenu="openContextMenu($event, tab.id)"
        >
          <Server v-if="tab.kind === 'ssh'" :size="13" class="terminal-tabs__icon" />
          <SquareTerminal v-else :size="13" class="terminal-tabs__icon" />
          <span class="terminal-tabs__title">{{ store.label(tab) }}</span>
          <span v-if="tab.owner === 'agent'" class="terminal-tabs__badge">Agent</span>
          <span v-if="tab.state === 'exited'" class="terminal-tabs__dot" aria-hidden="true" />
          <button
            class="terminal-tabs__close"
            type="button"
            title="关闭终端"
            @click.stop="handleClose(tab.id)"
          >
            <X :size="12" />
          </button>
        </div>
      </div>
    </div>

    <button
      ref="moreButton"
      type="button"
      class="terminal-tabs__more"
      :class="{ 'is-active': Boolean(overflowMenu) }"
      title="全部终端"
      aria-label="全部终端"
      aria-haspopup="menu"
      :aria-expanded="Boolean(overflowMenu)"
      @click.stop="toggleOverflowMenu"
    >
      <ListTree :size="13" />
      <span class="terminal-tabs__more-count">{{ store.sessions.length }}</span>
      <ChevronDown :size="11" />
    </button>
  </div>

  <Teleport to="body">
    <div
      v-if="overflowMenu"
      class="terminal-menu"
      role="menu"
      :style="{ top: `${overflowMenu.top}px`, right: `${overflowMenu.right}px` }"
      @click.stop
      @contextmenu.prevent
    >
      <div class="terminal-menu__list">
        <div
          v-for="tab in store.sessions"
          :key="tab.id"
          class="terminal-menu__session"
          :class="{ 'is-active': tab.id === store.activeId }"
        >
          <button
            type="button"
            class="terminal-menu__switch"
            role="menuitem"
            @click="selectSession(tab.id)"
          >
            <Server v-if="tab.kind === 'ssh'" :size="13" class="terminal-menu__icon" />
            <SquareTerminal v-else :size="13" class="terminal-menu__icon" />
            <span class="terminal-menu__name">{{ store.label(tab) }}</span>
            <span v-if="tab.owner === 'agent'" class="terminal-tabs__badge">Agent</span>
            <span v-if="tab.state === 'exited'" class="terminal-menu__state">已退出</span>
          </button>
          <button
            type="button"
            class="terminal-menu__close"
            title="关闭终端"
            @click.stop="handleClose(tab.id)"
          >
            <X :size="12" />
          </button>
        </div>
      </div>
      <div class="terminal-menu__separator" />
      <button
        type="button"
        class="terminal-menu__action"
        role="menuitem"
        :disabled="store.sessions.length < 2"
        @click="requestBatchClose('others')"
      >
        关闭其他终端
      </button>
      <button
        type="button"
        class="terminal-menu__action"
        role="menuitem"
        :disabled="!hasExited"
        @click="requestBatchClose('exited')"
      >
        关闭已退出终端
      </button>
      <button
        type="button"
        class="terminal-menu__action"
        role="menuitem"
        :disabled="!hasAgent"
        @click="requestBatchClose('agent')"
      >
        关闭 Agent 终端
      </button>
    </div>

    <div
      v-if="contextMenu"
      class="terminal-menu terminal-menu--context"
      role="menu"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      @click.stop
      @contextmenu.prevent
    >
      <button
        type="button"
        class="terminal-menu__action"
        role="menuitem"
        @click="handleClose(contextMenu.sessionId)"
      >
        关闭
      </button>
      <div class="terminal-menu__separator" />
      <button
        type="button"
        class="terminal-menu__action"
        role="menuitem"
        :disabled="store.sessions.length < 2"
        @click="requestBatchClose('others', contextMenu.sessionId)"
      >
        关闭其他终端
      </button>
      <button
        type="button"
        class="terminal-menu__action"
        role="menuitem"
        :disabled="!hasExited"
        @click="requestBatchClose('exited')"
      >
        关闭已退出终端
      </button>
      <button
        type="button"
        class="terminal-menu__action"
        role="menuitem"
        :disabled="!hasAgent"
        @click="requestBatchClose('agent')"
      >
        关闭 Agent 终端
      </button>
    </div>
  </Teleport>

  <UiConfirmDialog
    v-model:visible="confirmOpen"
    :title="pendingBatch ? BATCH_TITLES[pendingBatch.kind] : ''"
    confirm-text="关闭"
    danger
    :loading="batchBusy"
    @confirm="confirmBatchClose"
  >
    将关闭 {{ pendingBatch?.ids.length ?? 0 }} 个终端，终端中的运行进程会一并结束，确定继续吗？
  </UiConfirmDialog>
</template>

<style scoped>
.terminal-tabs-wrap {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 2px;
  min-width: 0;
  height: 100%;
}

.terminal-tabs-scroll {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 100%;
}

.terminal-tabs-scroll::before,
.terminal-tabs-scroll::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 1;
  width: 24px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 150ms ease;
}

.terminal-tabs-scroll::before {
  left: 0;
  background: linear-gradient(to right, var(--bg), transparent);
}

.terminal-tabs-scroll::after {
  right: 0;
  background: linear-gradient(to left, var(--bg), transparent);
}

.terminal-tabs-scroll.is-scroll-left::before,
.terminal-tabs-scroll.is-scroll-right::after {
  opacity: 1;
}

.terminal-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.terminal-tabs::-webkit-scrollbar {
  display: none;
}

.terminal-tabs__tab {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 4px 0 8px;
  border-radius: 4px;
  color: var(--text);
  font-size: 13px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.terminal-tabs__tab:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.terminal-tabs__tab.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--border);
}

.terminal-tabs__tab.is-exited {
  color: var(--text-subtle);
}

.terminal-tabs__tab.is-exited .terminal-tabs__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-disabled);
}

.terminal-tabs__tab:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.terminal-tabs__icon {
  flex-shrink: 0;
}

.terminal-tabs__title {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-tabs__badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10px;
  font-weight: 500;
  line-height: 15px;
}

.terminal-tabs__close {
  display: flex;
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
}

.terminal-tabs__close:hover {
  background: var(--surface-active);
}

.terminal-tabs__more {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 3px;
  height: 26px;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.terminal-tabs__more:hover,
.terminal-tabs__more.is-active {
  background: var(--surface-hover);
  color: var(--text);
}

.terminal-tabs__more:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.terminal-tabs__more-count {
  min-width: 10px;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1;
}

.terminal-menu {
  position: fixed;
  z-index: 100;
  display: flex;
  flex-direction: column;
  width: 280px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.terminal-menu--context {
  width: auto;
  min-width: 168px;
}

.terminal-menu__list {
  max-height: 280px;
  overflow-y: auto;
}

.terminal-menu__session {
  display: flex;
  align-items: center;
  min-width: 0;
  border-radius: 4px;
  transition: background-color 120ms ease;
}

.terminal-menu__session:hover {
  background: var(--surface-hover);
}

.terminal-menu__session.is-active {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.terminal-menu__switch {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 5px 8px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.terminal-menu__icon {
  flex-shrink: 0;
}

.terminal-menu__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-menu__state {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 10px;
}

.terminal-menu__close {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-right: 4px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.terminal-menu__close:hover {
  background: var(--surface-active);
  color: var(--text);
}

.terminal-menu__separator {
  height: 1px;
  margin: 4px 0;
  background: var(--border);
}

.terminal-menu__action {
  display: block;
  width: 100%;
  padding: 5px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.5;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.terminal-menu__action:hover:not(:disabled) {
  background: var(--surface-hover);
}

.terminal-menu__action:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.terminal-menu__action:focus-visible,
.terminal-menu__switch:focus-visible,
.terminal-menu__close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .terminal-tabs__tab,
  .terminal-tabs__more,
  .terminal-tabs-scroll::before,
  .terminal-tabs-scroll::after,
  .terminal-menu__session {
    transition: none;
  }
}
</style>
