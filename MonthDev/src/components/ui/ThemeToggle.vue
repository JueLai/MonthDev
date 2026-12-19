<script setup lang="ts">
import { Moon, Sun } from 'lucide-vue-next'
import { isDark, toggleTheme } from '../../utils/theme'
</script>

<template>
  <button
    type="button"
    class="theme-toggle"
    :aria-label="isDark ? '切换到浅色主题' : '切换到深色主题'"
    :title="isDark ? '切换到浅色主题' : '切换到深色主题'"
    @click="toggleTheme"
  >
    <Sun v-if="isDark" :size="14" />
    <Moon v-else :size="14" />
  </button>
</template>

<style scoped>
.theme-toggle {
  display: flex;
  flex-shrink: 0;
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

.theme-toggle:hover {
  background: var(--banner-surface);
  color: var(--banner-text);
}

.theme-toggle:focus-visible {
  outline: 1px solid var(--banner-focus);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .theme-toggle {
    transition: none;
  }
}
</style>
