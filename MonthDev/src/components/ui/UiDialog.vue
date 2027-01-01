<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Component } from 'vue'
import { X } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    visible: boolean
    title: string
    icon?: Component
    /** 宽度：数字按 px，字符串原样用（如 '70vw'） */
    width?: number | string
    /** 高度：同上；给了高度就是固定高度弹窗（内容区自己滚，底部按钮贴底） */
    height?: number | string
    closeOnMask?: boolean
    /** 透明无内边距容器：不渲染默认头部与底部操作区，由内容自行布局 */
    plain?: boolean
    /** 关闭前的拦截回调：返回 false 则留在弹窗内（例如有未保存的修改） */
    beforeClose?: () => boolean | Promise<boolean>
  }>(),
  {
    width: 440,
    closeOnMask: true,
    plain: false,
  },
)

/** 数字当 px，字符串（vw / % / calc）原样传 */
function sizeValue(value: number | string | undefined): string | undefined {
  if (value === undefined) return undefined
  return typeof value === 'number' ? `${value}px` : value
}

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
}>()

const panel = ref<HTMLElement | null>(null)
const maskEl = ref<HTMLElement | null>(null)
let previousActive: HTMLElement | null = null
let maskPressed = false

/** 多层弹窗叠开时（如项目管理弹窗 + 删除确认），只有最上层那个响应 Esc */
function isTopmost(): boolean {
  const masks = document.querySelectorAll('.ui-dialog-mask')
  return masks.length > 0 && masks[masks.length - 1] === maskEl.value
}

async function close() {
  if (!props.closeOnMask) return
  if (props.beforeClose) {
    const allowed = await props.beforeClose()
    if (!allowed) return
  }
  emit('update:visible', false)
}

function onMaskMousedown(event: MouseEvent) {
  maskPressed = event.target === event.currentTarget
}

function onMaskMouseup(event: MouseEvent) {
  const isFullClick = maskPressed && event.target === event.currentTarget
  maskPressed = false
  if (isFullClick) close()
}

function focusableElements() {
  if (!panel.value) return []
  const selector =
    'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'
  return Array.from(panel.value.querySelectorAll<HTMLElement>(selector))
}

function handleKeydown(event: KeyboardEvent) {
  if (!props.visible) return

  if (event.key === 'Escape') {
    if (props.closeOnMask && isTopmost()) close()
    return
  }

  if (event.key !== 'Tab') return

  const elements = focusableElements()
  if (!elements.length) return

  const first = elements[0]
  const last = elements[elements.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      previousActive = document.activeElement as HTMLElement | null
      return
    }
    previousActive?.focus?.()
    previousActive = null
  },
)

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="visible"
      ref="maskEl"
      class="ui-dialog-mask"
      @mousedown="onMaskMousedown"
      @mouseup="onMaskMouseup"
    >
      <div
        ref="panel"
        class="ui-dialog"
        :class="{ 'is-plain': plain, 'is-fixed-height': Boolean(height) }"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        :style="{ width: sizeValue(width), height: sizeValue(height) }"
      >
        <div v-if="!plain" class="ui-dialog__header">
          <div class="ui-dialog__heading">
            <span v-if="icon" class="ui-dialog__icon">
              <component :is="icon" :size="16" />
            </span>
            <h2 class="ui-dialog__title">{{ title }}</h2>
          </div>
          <button
            type="button"
            class="ui-dialog__close"
            aria-label="关闭"
            :disabled="!closeOnMask"
            @click="close"
          >
            <X :size="14" />
          </button>
        </div>
        <slot />
        <div v-if="!plain && $slots.actions" class="ui-dialog__actions">
          <slot name="actions" />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ui-dialog-mask {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--mask);
  -webkit-backdrop-filter: blur(1px);
  backdrop-filter: blur(2px);
  animation: ui-dialog-mask-in 120ms ease-out;
}

.ui-dialog {
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 64px);
  box-sizing: border-box;
  overflow-y: auto;
  padding: 20px;
  border-radius: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  color: var(--text);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
  animation: ui-dialog-in 120ms ease-out;
}

.ui-dialog.is-plain {
  overflow: visible;
  padding: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

/* 固定高度弹窗：头 / 内容 / 按钮三段式，只有内容区滚动，底部按钮始终贴底 */
.ui-dialog.is-fixed-height {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.ui-dialog.is-fixed-height > :not(.ui-dialog__header):not(.ui-dialog__actions) {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.ui-dialog.is-fixed-height .ui-dialog__actions {
  flex-shrink: 0;
}

.ui-dialog__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}

.ui-dialog__heading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ui-dialog__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text);
}

.ui-dialog__title {
  margin: 0;
  overflow: hidden;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-dialog__close {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ui-dialog__close:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.ui-dialog__close:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.ui-dialog__close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ui-dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 22px;
}

@keyframes ui-dialog-in {
  from {
    opacity: 0;
  }
}

@keyframes ui-dialog-mask-in {
  from {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ui-dialog-mask,
  .ui-dialog {
    animation: none;
  }

  .ui-dialog__close {
    transition: none;
  }
}
</style>
