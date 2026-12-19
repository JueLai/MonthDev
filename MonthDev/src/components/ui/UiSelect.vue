<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'

interface SelectOption {
  label: string
  value: string
  /** 可选的选项图标，展示在触发器与菜单项文字前 */
  icon?: Component
}

const props = withDefaults(
  defineProps<{
    options: SelectOption[]
    placeholder?: string
    disabled?: boolean
    placement?: 'bottom' | 'top'
    /** 附加到下拉菜单上的自定义类名，便于调用方按场景调整菜单样式 */
    menuClass?: string
  }>(),
  {
    placeholder: '请选择',
    disabled: false,
    placement: 'bottom',
    menuClass: '',
  },
)

const model = defineModel<string>()

/** 菜单与触发器、菜单与视口边缘的间距 */
const MENU_GAP = 4
const VIEWPORT_PADDING = 8
/** 菜单最大高度，超出后菜单内部滚动 */
const MENU_MAX_HEIGHT = 240

const open = ref(false)
const root = ref<HTMLElement | null>(null)
const menu = ref<HTMLElement | null>(null)
const menuStyle = ref<Record<string, string>>({})
const current = computed(() => props.options.find((option) => option.value === model.value))

/** 菜单固定定位到 body，避免被弹窗、滚动容器的 overflow 裁掉。 */
function updatePosition(): void {
  const trigger = root.value
  if (!trigger) return

  const rect = trigger.getBoundingClientRect()
  const height = menu.value?.offsetHeight ?? 0
  const spaceBelow = window.innerHeight - rect.bottom - MENU_GAP - VIEWPORT_PADDING
  const spaceAbove = rect.top - MENU_GAP - VIEWPORT_PADDING
  const needed = Math.min(height, MENU_MAX_HEIGHT)
  const fitBelow = spaceBelow >= needed
  const fitAbove = spaceAbove >= needed
  const placeTop =
    props.placement === 'top' ? fitAbove || spaceAbove > spaceBelow : !fitBelow && spaceAbove > spaceBelow

  const maxHeight = Math.max(96, Math.min(MENU_MAX_HEIGHT, placeTop ? spaceAbove : spaceBelow))
  const left = Math.max(
    VIEWPORT_PADDING,
    Math.min(rect.left, window.innerWidth - rect.width - VIEWPORT_PADDING)
  )

  menuStyle.value = {
    left: `${left}px`,
    minWidth: `${rect.width}px`,
    maxWidth: `${window.innerWidth - left - VIEWPORT_PADDING}px`,
    maxHeight: `${maxHeight}px`,
    ...(placeTop
      ? { top: 'auto', bottom: `${window.innerHeight - rect.top + MENU_GAP}px` }
      : { top: `${rect.bottom + MENU_GAP}px`, bottom: 'auto' }),
  }
}

function handleScroll(event: Event): void {
  // 菜单内部滚动不重新定位
  const target = event.target as Node | null
  if (target && menu.value?.contains(target)) return
  updatePosition()
}

function bindGlobal(): void {
  window.addEventListener('scroll', handleScroll, true)
  window.addEventListener('resize', updatePosition)
}

function unbindGlobal(): void {
  window.removeEventListener('scroll', handleScroll, true)
  window.removeEventListener('resize', updatePosition)
}

watch(open, async (value) => {
  if (!value) {
    unbindGlobal()
    return
  }
  await nextTick()
  updatePosition()
  bindGlobal()
})

function toggle() {
  if (props.disabled) return
  open.value = !open.value
  // 先用触发器位置占位，避免菜单在首次渲染时闪到视口左上角
  if (open.value) updatePosition()
}

function select(option: SelectOption) {
  model.value = option.value
  open.value = false
}

function handleDocumentClick(event: MouseEvent) {
  if (!open.value) return
  const target = event.target as Node | null
  if (!target) return
  if (root.value?.contains(target) || menu.value?.contains(target)) return
  open.value = false
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') open.value = false
}

onMounted(() => {
  document.addEventListener('click', handleDocumentClick)
  document.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocumentClick)
  document.removeEventListener('keydown', handleKeydown)
  unbindGlobal()
})
</script>

<template>
  <div ref="root" class="ui-select" :class="{ 'is-disabled': disabled }">
    <button
      type="button"
      class="ui-select__trigger"
      :class="{ 'is-placeholder': !current }"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :disabled="disabled"
      @click="toggle"
    >
      <component
        :is="current.icon"
        v-if="current?.icon"
        :size="12"
        class="ui-select__icon"
      />
      <span class="ui-select__label">{{ current?.label ?? placeholder }}</span>
      <ChevronDown class="ui-select__chevron" :class="{ 'is-open': open }" :size="14" />
    </button>

    <Teleport to="body">
      <div
        v-if="open"
        ref="menu"
        class="ui-select__menu"
        :class="menuClass"
        :style="menuStyle"
        role="listbox"
      >
        <button
          v-for="option in options"
          :key="option.value"
          type="button"
          class="ui-select__option"
          :class="{ 'is-selected': option.value === model }"
          role="option"
          :aria-selected="option.value === model"
          @click="select(option)"
        >
          <span class="ui-select__option-main">
            <component
              :is="option.icon"
              v-if="option.icon"
              :size="12"
              class="ui-select__icon"
            />
            <span class="ui-select__option-label">{{ option.label }}</span>
          </span>
          <Check v-if="option.value === model" :size="13" />
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.ui-select {
  position: relative;
  display: inline-block;
  min-width: 180px;
}

.ui-select__trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 30px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
  transition: border-color 150ms ease;
}

.ui-select__trigger:hover:not(:disabled) {
  border-color: var(--border-strong);
}

.ui-select__trigger:focus-visible {
  outline: none;
  border-color: var(--accent);
}

.ui-select__trigger.is-placeholder {
  color: var(--text-subtle);
}

.ui-select.is-disabled .ui-select__trigger {
  background: var(--surface-muted);
  color: var(--text-disabled);
  cursor: default;
}

.ui-select__icon {
  flex-shrink: 0;
  color: var(--text-muted);
}

.ui-select__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-select__chevron {
  flex-shrink: 0;
  color: var(--text-muted);
  transition: transform 150ms ease;
}

.ui-select__chevron.is-open {
  transform: rotate(180deg);
}

/* 传送到 body 后用固定定位，并压在弹窗（200）之上 */
.ui-select__menu {
  position: fixed;
  z-index: 250;
  box-sizing: border-box;
  padding: 4px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
}

.ui-select__option {
  display: flex;
  align-items: center;
  justify-content: space-between;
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
  cursor: pointer;
}

.ui-select__option-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.ui-select__option-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-select__option:hover {
  background: var(--surface-hover);
}

.ui-select__option.is-selected {
  font-weight: 500;
}

.ui-select__option:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .ui-select__trigger,
  .ui-select__chevron {
    transition: none;
  }
}
</style>
