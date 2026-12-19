<script setup lang="ts">
import { LoaderCircle } from 'lucide-vue-next'

withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
    size?: 'sm' | 'md'
    type?: 'button' | 'submit'
    disabled?: boolean
    loading?: boolean
  }>(),
  {
    variant: 'secondary',
    size: 'md',
    type: 'button',
    disabled: false,
    loading: false,
  },
)
</script>

<template>
  <button
    :type="type"
    class="ui-button"
    :class="[`ui-button--${variant}`, `ui-button--${size}`]"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
  >
    <LoaderCircle v-if="loading" class="ui-button__spinner" :size="14" />
    <slot />
  </button>
</template>

<style scoped>
.ui-button__spinner {
  flex-shrink: 0;
  animation: ui-button-spin 800ms linear infinite;
}

@keyframes ui-button-spin {
  to {
    transform: rotate(360deg);
  }
}
.ui-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid transparent;
  border-radius: 4px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.ui-button--md {
  height: 30px;
  padding: 0 12px;
}

.ui-button--sm {
  height: 26px;
  padding: 0 8px;
  font-size: 12px;
}

.ui-button--primary {
  background: var(--solid-bg);
  border-color: var(--solid-bg);
  color: var(--solid-text);
}

.ui-button--primary:hover:not(:disabled) {
  background: var(--solid-bg-hover);
  border-color: var(--solid-bg-hover);
}

.ui-button--primary:active:not(:disabled) {
  background: var(--solid-bg-active);
  border-color: var(--solid-bg-active);
}

.ui-button--secondary {
  background: var(--surface);
  border-color: var(--border);
  color: var(--text);
}

.ui-button--secondary:hover:not(:disabled) {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}

.ui-button--secondary:active:not(:disabled) {
  background: var(--surface-active);
}

.ui-button--ghost {
  background: transparent;
  color: var(--text);
}

.ui-button--ghost:hover:not(:disabled) {
  background: var(--surface-hover);
}

.ui-button--ghost:active:not(:disabled) {
  background: var(--surface-active);
}

.ui-button--danger {
  background: transparent;
  color: var(--danger);
}

.ui-button--danger:hover:not(:disabled) {
  background: var(--danger-soft);
}

.ui-button--danger:active:not(:disabled) {
  background: var(--danger-soft);
}

.ui-button:disabled {
  cursor: default;
  opacity: 0.45;
}

.ui-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .ui-button {
    transition: none;
  }

  .ui-button__spinner {
    animation: none;
  }
}
</style>
