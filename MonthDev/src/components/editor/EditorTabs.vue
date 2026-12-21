<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { LayoutDashboard, X } from 'lucide-vue-next'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import { useEditorStore } from '../../stores/editor'

const store = useEditorStore()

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
    x: Math.min(event.clientX, window.innerWidth - 200),
    y: Math.min(event.clientY, window.innerHeight - 220),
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

function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeMenu()
}

onMounted(() => {
  window.addEventListener('click', closeMenu)
  window.addEventListener('resize', closeMenu)
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('click', closeMenu)
  window.removeEventListener('resize', closeMenu)
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <div class="tabs-bar">
    <div class="tabs" @scroll="closeMenu" @wheel="onTabsWheel">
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

  <Teleport to="body">
    <div
      v-if="menu"
      class="tab-menu"
      role="menu"
      :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
      @contextmenu.prevent
    >
      <button type="button" class="tab-menu__item" role="menuitem" @click="runMenuAction('current')">
        关闭
      </button>
      <button
        type="button"
        class="tab-menu__item"
        role="menuitem"
        :disabled="!canCloseOthers"
        @click="runMenuAction('others')"
      >
        关闭其他
      </button>
      <button
        type="button"
        class="tab-menu__item"
        role="menuitem"
        :disabled="!canCloseToRight"
        @click="runMenuAction('right')"
      >
        关闭右侧标签页
      </button>
      <button
        type="button"
        class="tab-menu__item"
        role="menuitem"
        :disabled="!canCloseSaved"
        @click="runMenuAction('saved')"
      >
        关闭已保存
      </button>
      <div class="tab-menu__separator" />
      <button type="button" class="tab-menu__item" role="menuitem" @click="openDiff">
        查看差异
      </button>
      <div class="tab-menu__separator" />
      <button type="button" class="tab-menu__item" role="menuitem" @click="copyPath('absolute')">
        复制路径
      </button>
      <button type="button" class="tab-menu__item" role="menuitem" @click="copyPath('relative')">
        复制相对路径
      </button>
    </div>
  </Teleport>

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

.tab-menu {
  position: fixed;
  z-index: 100;
  min-width: 176px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.tab-menu__item {
  display: block;
  width: 100%;
  padding: 4px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.tab-menu__item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.tab-menu__item:active:not(:disabled) {
  background: var(--surface-active);
}

.tab-menu__item:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.tab-menu__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.tab-menu__separator {
  height: 1px;
  margin: 4px 0;
  background: var(--border);
}

@media (prefers-reduced-motion: reduce) {
  .tab,
  .tab__close {
    transition: none;
  }
}
</style>
