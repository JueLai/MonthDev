<script setup lang="ts">
import { computed, type Component } from 'vue'

const props = withDefaults(
  defineProps<{
    title: string
    icon: Component
    count?: number
    bodyHeight?: string
    /** 撑满所在栅格行，内容区随之伸展 */
    fill?: boolean
  }>(),
  {
    count: undefined,
    bodyHeight: '',
    fill: false,
  },
)

const bodyStyle = computed(() => {
  if (!props.bodyHeight) return undefined
  return props.fill ? { minHeight: props.bodyHeight } : { height: props.bodyHeight }
})
</script>

<template>
  <section
    class="control-card"
    :class="{ 'is-fill': fill }"
    :style="bodyHeight ? { '--card-body-height': bodyHeight } : undefined"
  >
    <header class="control-card__head">
      <span class="control-card__title">
        <component :is="icon" :size="14" />
        <span>{{ title }}</span>
        <span v-if="count !== undefined" class="control-card__count">{{ count }}</span>
      </span>
      <div class="control-card__actions">
        <slot name="actions" />
      </div>
    </header>
    <div class="control-card__body" :style="bodyStyle">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.control-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.control-card.is-fill {
  height: 100%;
}

.control-card.is-fill .control-card__body {
  flex: 1;
}

.control-card__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  height: 34px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
}

.control-card__title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.control-card__count {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 10px;
  font-weight: 500;
  line-height: 17px;
}

.control-card__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
}

.control-card__body {
  min-height: 0;
  overflow: auto;
}

/* 控制面板变窄、卡片不再撑满栅格行时，填充卡片回到固定高度，内容内部滚动 */
@container control-panel (max-width: 1000px) {
  .control-card.is-fill {
    height: auto;
  }

  .control-card.is-fill .control-card__body {
    flex: none;
    height: var(--card-body-height, 300px);
  }
}
</style>
