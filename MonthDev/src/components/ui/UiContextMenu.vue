<script lang="ts">
/**
 * 全局唯一：同一时刻只允许一个右键菜单存在。
 * 任何一处打开新菜单时，先把上一个菜单实例关掉（否则右键另一处会同时看到两个菜单）。
 */
let openMenu: { close: () => void } | null = null
</script>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Check, ChevronRight } from 'lucide-vue-next'
import { isSeparator, type UiMenuEntry, type UiMenuItem } from './contextMenu'

const props = withDefaults(
  defineProps<{
    visible: boolean
    /** 视口坐标（clientX / clientY），越界时由组件自己夹回视口 */
    x: number
    y: number
    /** 菜单项；自定义内容（#before / 默认插槽）时可不传 */
    items?: UiMenuEntry[]
    minWidth?: number
  }>(),
  {
    items: () => [],
    minWidth: 176,
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', key: string): void
}>()

const instance = { close: () => emit('close') }

/** 打开自己时关掉别的菜单；关闭时只清理自己的登记 */
watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      if (openMenu && openMenu !== instance) openMenu.close()
      openMenu = instance
    } else if (openMenu === instance) {
      openMenu = null
    }
  },
  { immediate: true },
)

/** 菜单与视口边缘的最小距离 */
const VIEWPORT_PADDING = 8

const menu = ref<HTMLElement | null>(null)
const position = ref<{ left: number; top: number }>({ left: props.x, top: props.y })
const menuStyle = ref<Record<string, string>>({})

/** 当前展开的子菜单（只支持一层）；null = 未展开 */
const submenu = ref<{ key: string; items: UiMenuEntry[] } | null>(null)
const submenuEl = ref<HTMLElement | null>(null)
const submenuStyle = ref<Record<string, string>>({})

function closeSubmenu(): void {
  submenu.value = null
}

/** 贴着父项右侧弹出子菜单，右边放不下就翻到左侧，上下夹回视口 */
async function openSubmenu(entry: UiMenuItem, event: MouseEvent): Promise<void> {
  if (entry.disabled || !entry.children?.length) return
  if (submenu.value?.key === entry.key) return
  const trigger = event.currentTarget as HTMLElement | null
  if (!trigger) return

  const rect = trigger.getBoundingClientRect()
  submenu.value = { key: entry.key, items: entry.children }
  submenuStyle.value = {
    left: `${rect.right + 2}px`,
    top: `${rect.top - 4}px`,
    minWidth: `${props.minWidth}px`,
  }
  await nextTick()
  const el = submenuEl.value
  if (!el) return
  const width = el.offsetWidth
  const height = el.offsetHeight
  const right = rect.right + 2 + width
  const left = right > window.innerWidth - VIEWPORT_PADDING ? rect.left - width - 2 : rect.right + 2
  const top = Math.min(rect.top - 4, window.innerHeight - height - VIEWPORT_PADDING)
  submenuStyle.value = {
    left: `${Math.max(VIEWPORT_PADDING, left)}px`,
    top: `${Math.max(VIEWPORT_PADDING, top)}px`,
    minWidth: `${props.minWidth}px`,
  }
}

/** 先按原始坐标渲染，量到尺寸后把菜单夹进视口：靠右/靠下时自动往左/往上收 */
function clampIntoViewport(): void {
  const el = menu.value
  if (!el) return
  const maxLeft = window.innerWidth - el.offsetWidth - VIEWPORT_PADDING
  const maxTop = window.innerHeight - el.offsetHeight - VIEWPORT_PADDING
  menuStyle.value = {
    left: `${Math.max(VIEWPORT_PADDING, Math.min(position.value.left, maxLeft))}px`,
    top: `${Math.max(VIEWPORT_PADDING, Math.min(position.value.top, maxTop))}px`,
    minWidth: `${props.minWidth}px`,
  }
}

watch(
  () => [props.visible, props.x, props.y, props.minWidth] as const,
  async ([visible]) => {
    if (!visible) return
    position.value = { left: props.x, top: props.y }
    // 让内容先落一次再量高度：条目数量变化（disabled/条件项）后也能重新夹回视口
    await nextTick()
    clampIntoViewport()
  },
  { immediate: true },
)

watch(
  () => props.items,
  async () => {
    if (!props.visible) return
    await nextTick()
    clampIntoViewport()
  },
  { deep: true },
)

watch(
  () => props.visible,
  (visible) => {
    if (!visible) closeSubmenu()
  },
)

function select(key: string): void {
  closeSubmenu()
  emit('select', key)
  emit('close')
}

/** 菜单与子菜单都算“菜单内部”，点击 / 滚动它们时不应关菜单 */
function inside(event: Event): boolean {
  const target = event.target as Node | null
  if (!target) return false
  return Boolean(menu.value?.contains(target) || submenuEl.value?.contains(target))
}

function handleWindowClick(event: MouseEvent): void {
  if (!props.visible) return
  if (inside(event)) return
  emit('close')
}

/**
 * 只有用户主动滚动（滚轮 / 触摸）才关菜单：程序性滚动不算。
 * AI 流式输出时聊天面板会在每个分片后自动跟到底部（el.scrollTop = ...），
 * 监听 scroll 的话菜单刚弹出来就被下一次自动滚动收掉了。菜单内部滚动也不关。
 */
function handleUserScroll(event: Event): void {
  if (!props.visible) return
  if (inside(event)) return
  emit('close')
}

function handleWindowResize(): void {
  if (props.visible) emit('close')
}

function handleGlobalKeydown(event: KeyboardEvent): void {
  if (props.visible && event.key === 'Escape') emit('close')
}

onMounted(() => {
  window.addEventListener('click', handleWindowClick)
  window.addEventListener('resize', handleWindowResize)
  window.addEventListener('wheel', handleUserScroll, { capture: true, passive: true })
  window.addEventListener('touchmove', handleUserScroll, { capture: true, passive: true })
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  if (openMenu === instance) openMenu = null
  window.removeEventListener('click', handleWindowClick)
  window.removeEventListener('resize', handleWindowResize)
  window.removeEventListener('wheel', handleUserScroll, true)
  window.removeEventListener('touchmove', handleUserScroll, true)
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="menu"
      class="ui-menu"
      role="menu"
      :style="menuStyle"
      @click.stop
      @contextmenu.prevent
    >
      <slot name="before">
        <template v-for="(entry, index) in items" :key="index">
          <div v-if="isSeparator(entry)" class="ui-menu__separator" />
          <button
            v-else
            type="button"
            class="ui-menu__item"
            :class="{ 'is-danger': entry.danger, 'has-children': Boolean(entry.children?.length) }"
            role="menuitem"
            :disabled="entry.disabled"
            :aria-haspopup="entry.children?.length ? 'menu' : undefined"
            @mousedown.prevent
            @mouseenter="entry.children?.length ? openSubmenu(entry, $event) : closeSubmenu()"
            @click="entry.children?.length ? openSubmenu(entry, $event) : select(entry.key)"
          >
            <span v-if="entry.swatch" class="ui-menu__swatch" :style="{ background: entry.swatch }" />
            <component :is="entry.icon" v-else-if="entry.icon" :size="13" class="ui-menu__icon" />
            <span class="ui-menu__label">{{ entry.label }}</span>
            <ChevronRight
              v-if="entry.children?.length"
              :size="13"
              class="ui-menu__icon ui-menu__chevron"
            />
            <Check v-else-if="entry.checked" :size="13" class="ui-menu__icon" />
          </button>
        </template>
      </slot>
      <!-- 默认插槽：完全自定义内容（如带提示行、分组的菜单），用 ui-menu__* 类名保持样式统一 -->
      <slot />
    </div>

    <!-- 二级菜单（只展开一层）：自己位置固定，与主菜单分开定位 -->
    <div
      v-if="visible && submenu"
      ref="submenuEl"
      class="ui-menu ui-menu--submenu"
      role="menu"
      :style="submenuStyle"
      @click.stop
      @contextmenu.prevent
    >
      <template v-for="(entry, index) in submenu.items" :key="index">
        <div v-if="isSeparator(entry)" class="ui-menu__separator" />
        <button
          v-else
          type="button"
          class="ui-menu__item"
          role="menuitem"
          :disabled="entry.disabled"
          @mousedown.prevent
          @click="select(entry.key)"
        >
          <span v-if="entry.swatch" class="ui-menu__swatch" :style="{ background: entry.swatch }" />
          <component :is="entry.icon" v-else-if="entry.icon" :size="13" class="ui-menu__icon" />
          <span class="ui-menu__label">{{ entry.label }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>

<!--
  样式不加 scoped：默认插槽 / #before 里的自定义内容也要能用 ui-menu__* 类名，
  这样各处的菜单共用同一套间距、圆角、悬停与分隔线。
-->
<style>
.ui-menu {
  position: fixed;
  z-index: 250;
  max-height: calc(100vh - 16px);
  padding: 4px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.ui-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;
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

.ui-menu__item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.ui-menu__item:active:not(:disabled) {
  background: var(--surface-active);
}

.ui-menu__item:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.ui-menu__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ui-menu__item.is-danger {
  color: var(--danger);
}

.ui-menu__item.is-danger:hover:not(:disabled) {
  background: var(--danger-soft);
}

.ui-menu__icon {
  flex-shrink: 0;
}

.ui-menu__chevron {
  color: var(--text-muted);
}

.ui-menu__swatch {
  flex-shrink: 0;
  width: 13px;
  height: 13px;
  border: 1px solid var(--border-strong);
  border-radius: 3px;
}

.ui-menu__label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ui-menu__hint {
  padding: 3px 8px 4px;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
}

.ui-menu__separator {
  height: 1px;
  margin: 4px 0;
  background: var(--border);
}
</style>
