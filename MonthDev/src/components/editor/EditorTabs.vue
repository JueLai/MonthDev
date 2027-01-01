<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { LayoutDashboard, X } from 'lucide-vue-next'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import UiContextMenu from '../ui/UiContextMenu.vue'
import { SEPARATOR, type UiMenuEntry } from '../ui/contextMenu'
import { useEditorStore } from '../../stores/editor'

const store = useEditorStore()

const tabsRef = ref<HTMLElement | null>(null)

/**
 * 把激活的标签页滚到可见区域（横向）。
 * 目录树点击、AI 打开文件都会改 activePath，这里统一负责定位。
 * 用 getBoundingClientRect 量当前屏幕位置（已含滚动，调整 scrollLeft 是 1:1 的），
 * 不依赖 offsetLeft/offsetParent；重复调用是幂等的，已经在可见区内就不动。
 */
function scrollActiveIntoView() {
  const container = tabsRef.value
  if (!container) return
  const active = container.querySelector<HTMLElement>('.tab.is-active')
  if (!active) return

  const activeRect = active.getBoundingClientRect()
  // 还没布局（或标签处于隐藏的面试区）时不处理，等下一帧
  if (activeRect.width === 0 && activeRect.height === 0) {
    requestAnimationFrame(scrollActiveIntoView)
    return
  }

  const containerRect = container.getBoundingClientRect()
  // 开头的固定标签页是 sticky 的，会盖在滚动区左侧：可见区的左边界以它的右边缘为准
  let visibleLeft = containerRect.left
  for (const el of container.querySelectorAll<HTMLElement>('.tab.is-fixed')) {
    visibleLeft = Math.max(visibleLeft, el.getBoundingClientRect().right)
  }
  const visibleRight = containerRect.right

  const gap = 8
  if (activeRect.left < visibleLeft) {
    container.scrollLeft -= visibleLeft - activeRect.left + gap
  } else if (activeRect.right > visibleRight) {
    container.scrollLeft += activeRect.right - visibleRight + gap
  }
}

/**
 * 激活标签变化（切文件 / AI 打开）或标签数量变化（新建标签、关闭）后定位；
 * flush: 'post' 保证量到的是更新后的 DOM。
 */
watch(
  () => [store.activePath, store.tabs.length],
  () => {
    void nextTick(() => requestAnimationFrame(scrollActiveIntoView))
  },
  { flush: 'post' },
)

onMounted(() => {
  void nextTick(() => requestAnimationFrame(scrollActiveIntoView))
})

const menu = ref<{ x: number; y: number; path: string } | null>(null)

const menuIndex = computed(() => {
  if (!menu.value) return -1
  const path = menu.value.path
  return store.tabs.findIndex((tab) => tab.path === path)
})

const canCloseOthers = computed(() => {
  if (!menu.value) return false
  return store.tabs.some((tab) => !tab.fixed && tab.path !== menu.value?.path)
})
const canCloseToRight = computed(() => menuIndex.value >= 0 && menuIndex.value < store.tabs.length - 1)
const canCloseSaved = computed(() => store.tabs.some((tab) => !tab.fixed && !tab.dirty))

function openMenu(event: MouseEvent, path: string) {
  event.preventDefault()
  const tab = store.tabs.find((item) => item.path === path)
  if (tab?.fixed) return
  menu.value = {
    x: event.clientX,
    y: event.clientY,
    path,
  }
}

function closeMenu() {
  menu.value = null
}

function onTabsWheel(event: WheelEvent) {
  const el = event.currentTarget as HTMLElement
  if (el.scrollWidth <= el.clientWidth) return
  // 横向滚轮（触控板横滑）沿用原生行为，只把纵向滚动转换为横向滚动
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
  const step = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
  el.scrollLeft += step
  event.preventDefault()
}

const pendingClose = ref<(() => void) | null>(null)
const confirmOpen = computed({
  get: () => pendingClose.value !== null,
  set: (value: boolean) => {
    if (!value) pendingClose.value = null
  },
})

function guardClose(paths: string[], run: () => void) {
  const hasDirty = store.tabs.some((tab) => tab.dirty && paths.includes(tab.path))
  if (!hasDirty) {
    run()
    return
  }
  pendingClose.value = run
}

function runClose() {
  const run = pendingClose.value
  pendingClose.value = null
  run?.()
}

function closeTab(path: string) {
  guardClose([path], () => store.closeTab(path))
}

function runMenuAction(action: 'current' | 'others' | 'right' | 'saved') {
  if (!menu.value) return

  const path = menu.value.path
  const index = menuIndex.value

  if (action === 'current') {
    closeTab(path)
  } else if (action === 'others') {
    const paths = store.tabs.filter((tab) => tab.path !== path).map((tab) => tab.path)
    guardClose(paths, () => store.closeOthers(path))
  } else if (action === 'right') {
    const paths = store.tabs.slice(index + 1).map((tab) => tab.path)
    guardClose(paths, () => store.closeTabsToRight(path))
  } else {
    store.closeSavedTabs()
  }

  closeMenu()
}

function copyPath(mode: 'absolute' | 'relative') {
  if (!menu.value) return

  const path = menu.value.path
  closeMenu()
  navigator.clipboard.writeText(mode === 'absolute' ? `/${path}` : path)
}

function openDiff() {
  const path = menu.value?.path
  if (!path) return

  store.openDiff(path)
  closeMenu()
}

const menuItems = computed<UiMenuEntry[]>(() => [
  { key: 'current', label: '关闭' },
  { key: 'others', label: '关闭其他', disabled: !canCloseOthers.value },
  { key: 'right', label: '关闭右侧标签页', disabled: !canCloseToRight.value },
  { key: 'saved', label: '关闭已保存', disabled: !canCloseSaved.value },
  SEPARATOR,
  { key: 'diff', label: '查看差异' },
  SEPARATOR,
  { key: 'absolute', label: '复制路径' },
  { key: 'relative', label: '复制相对路径' },
])

function handleMenuSelect(key: string) {
  if (key === 'diff') openDiff()
  else if (key === 'absolute' || key === 'relative') copyPath(key)
  else runMenuAction(key as 'current' | 'others' | 'right' | 'saved')
}
</script>

<template>
  <div class="tabs-bar">
    <div ref="tabsRef" class="tabs" @scroll="closeMenu" @wheel="onTabsWheel">
      <div
        v-for="tab in store.tabs"
        :key="tab.path"
        class="tab"
        :class="{ 'is-active': tab.path === store.activePath, 'is-fixed': tab.fixed }"
        role="tab"
        tabindex="0"
        @click="store.openFile(tab.path)"
        @keydown.enter="store.openFile(tab.path)"
        @contextmenu="openMenu($event, tab.path)"
      >
        <LayoutDashboard v-if="tab.fixed" :size="13" />
        <span class="tab__name">{{ tab.name }}</span>
        <span v-if="tab.dirty" class="tab__dirty" />
        <button v-if="!tab.fixed" type="button" class="tab__close" @click.stop="closeTab(tab.path)">
          <X :size="13" />
        </button>
      </div>
    </div>

    <div v-if="$slots.actions" class="tabs-bar__actions">
      <slot name="actions" />
    </div>
  </div>

  <UiContextMenu
    :visible="Boolean(menu)"
    :x="menu?.x ?? 0"
    :y="menu?.y ?? 0"
    :items="menuItems"
    @close="closeMenu"
    @select="handleMenuSelect"
  />

  <UiConfirmDialog
    v-model:visible="confirmOpen"
    title="未保存的修改"
    confirm-text="关闭"
    danger
    @confirm="runClose"
  >
    有未保存的修改，确定关闭吗？
  </UiConfirmDialog>
</template>

<style scoped>
.tabs-bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  height: 34px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.tabs {
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  height: 100%;
  overflow-x: auto;
}

.tabs-bar__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
}

.tab {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 8px 0 12px;
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms ease;
}

.tab:hover {
  background: var(--surface-hover);
}

.tab.is-active {
  background: var(--surface);
  color: var(--text);
  font-weight: 500;
  cursor: default;
}

.tab.is-fixed {
  position: sticky;
  left: 0;
  z-index: 1;
  padding-right: 12px;
  border-right: 1px solid var(--border);
  background: var(--bg);
}

.tab.is-fixed:hover {
  background: var(--surface-hover);
}

.tab.is-fixed.is-active {
  background: var(--surface);
  cursor: default;
}

.tab:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.tab__dirty {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-subtle);
}

.tab__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.tab__close:hover {
  background: var(--surface-active);
}

.tab__close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .tab,
  .tab__close {
    transition: none;
  }
}
</style>
