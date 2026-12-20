<script setup lang="ts">
defineProps<{
  sidebarOpen: boolean
  terminalOpen: boolean
  aiOpen: boolean
}>()

const emit = defineEmits<{
  (e: 'toggle-sidebar'): void
  (e: 'toggle-terminal'): void
  (e: 'toggle-ai'): void
}>()
</script>

<template>
  <div class="layout-toggles" role="group" aria-label="布局切换">
    <button
      type="button"
      class="layout-toggles__button"
      :class="{ 'is-active': sidebarOpen }"
      :aria-pressed="sidebarOpen"
      title="切换文件树"
      aria-label="切换文件树"
      @click="emit('toggle-sidebar')"
    >
      <svg class="layout-toggles__icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <rect
          v-if="sidebarOpen"
          x="2.6"
          y="2.6"
          width="3.2"
          height="10.8"
          fill="currentColor"
        />
        <line v-else x1="5.8" y1="2" x2="5.8" y2="14" stroke="currentColor" stroke-width="1.25" />
        <rect
          x="2"
          y="2"
          width="12"
          height="12"
          fill="none"
          stroke="currentColor"
          stroke-width="1.35"
        />
      </svg>
    </button>
    <button
      type="button"
      class="layout-toggles__button"
      :class="{ 'is-active': terminalOpen }"
      :aria-pressed="terminalOpen"
      title="切换底部终端"
      aria-label="切换底部终端"
      @click="emit('toggle-terminal')"
    >
      <svg class="layout-toggles__icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <rect
          v-if="terminalOpen"
          x="2.6"
          y="9.4"
          width="10.8"
          height="4"
          fill="currentColor"
        />
        <line v-else x1="2" y1="9.4" x2="14" y2="9.4" stroke="currentColor" stroke-width="1.25" />
        <rect
          x="2"
          y="2"
          width="12"
          height="12"
          fill="none"
          stroke="currentColor"
          stroke-width="1.35"
        />
      </svg>
    </button>
    <button
      type="button"
      class="layout-toggles__button"
      :class="{ 'is-active': aiOpen }"
      :aria-pressed="aiOpen"
      title="切换 AI 面板"
      aria-label="切换 AI 面板"
      @click="emit('toggle-ai')"
    >
      <svg class="layout-toggles__icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <rect
          v-if="aiOpen"
          x="10.2"
          y="2.6"
          width="3.2"
          height="10.8"
          fill="currentColor"
        />
        <line v-else x1="10.2" y1="2" x2="10.2" y2="14" stroke="currentColor" stroke-width="1.25" />
        <rect
          x="2"
          y="2"
          width="12"
          height="12"
          fill="none"
          stroke="currentColor"
          stroke-width="1.35"
        />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.layout-toggles {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
}

.layout-toggles__button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--banner-text-muted);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.layout-toggles__button:hover {
  background: var(--banner-surface);
  color: var(--banner-text);
}

.layout-toggles__button.is-active {
  color: var(--banner-text);
}

.layout-toggles__button:focus-visible {
  outline: 1px solid var(--banner-focus);
  outline-offset: -1px;
}

.layout-toggles__icon {
  display: block;
}

@media (prefers-reduced-motion: reduce) {
  .layout-toggles__button {
    transition: none;
  }
}
</style>
