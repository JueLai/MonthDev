<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, X } from 'lucide-vue-next'
import { useToastStore, type ToastType } from '../../stores/toast'

const toast = useToastStore()

const icons = {
  success: CircleCheck,
  error: CircleAlert,
  info: Info,
} as const satisfies Record<ToastType, unknown>

const labels: Record<ToastType, string> = {
  success: '成功',
  error: '错误',
  info: '提示',
}
</script>

<template>
  <Teleport to="body">
    <div class="toast-host" aria-live="polite">
      <TransitionGroup name="toast" tag="div" class="toast-host__stack">
        <div
          v-for="item in toast.items"
          :key="item.id"
          class="toast"
          :class="`toast--${item.type}`"
          :role="item.type === 'error' ? 'alert' : 'status'"
          @mouseenter="toast.hold(item.id)"
          @mouseleave="toast.release(item.id)"
        >
          <component :is="icons[item.type]" class="toast__icon" :size="16" :aria-label="labels[item.type]" />
          <span class="toast__text">{{ item.message }}</span>
          <button
            type="button"
            class="toast__close"
            aria-label="关闭提示"
            @click="toast.dismiss(item.id)"
          >
            <X :size="14" />
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-host {
  position: fixed;
  top: 60px;
  left: 50%;
  z-index: 300;
  display: flex;
  justify-content: center;
  max-width: calc(100vw - 32px);
  transform: translateX(-50%);
  pointer-events: none;
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.toast-host__stack {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 100%;
}

.toast {
  --tone: var(--accent);

  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 12px 12px 12px 14px;
  border-radius: 8px;
  background: var(--accent-soft);
  box-shadow:
    var(--shadow-1),
    0 10px 28px -10px rgba(15, 15, 15, 0.28);
  max-width: min(420px, calc(100vw - 32px));
  pointer-events: auto;
}

.toast--success {
  --tone: var(--success);
  background: var(--success-soft);
}

.toast--error {
  --tone: var(--danger);
  background: var(--danger-soft);
}

.toast--info {
  background: var(--accent-soft);
}

.toast__icon {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--tone);
}

.toast__text {
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-size: 13px;
  line-height: 1.6;
  word-break: break-word;
}

.toast__close {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.toast__close:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.toast__close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.toast-enter-active,
.toast-leave-active {
  transition:
    opacity 150ms ease,
    transform 150ms ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

.toast-move {
  transition: transform 150ms ease;
}

@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,
  .toast-leave-active,
  .toast-move {
    transition: opacity 150ms ease;
  }

  .toast-enter-from,
  .toast-leave-to {
    transform: none;
  }
}
</style>
