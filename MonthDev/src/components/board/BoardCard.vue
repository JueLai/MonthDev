<script setup lang="ts">
import type { Component } from 'vue'

defineProps<{
  title: string
  icon?: Component
}>()
</script>

<template>
  <section class="board-card">
    <header class="board-card__head">
      <div class="board-card__heading">
        <component :is="icon" v-if="icon" class="board-card__icon" :size="14" />
        <h2 class="board-card__title">{{ title }}</h2>
      </div>
      <div class="board-card__actions">
        <slot name="actions" />
      </div>
    </header>
    <div class="board-card__body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.board-card {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.board-card__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 18px;
  margin-bottom: 10px;
}

.board-card__heading {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.board-card__icon {
  flex-shrink: 0;
  color: var(--text-muted);
}

.board-card__title {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: normal;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.board-card__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
}

.board-card__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
</style>
