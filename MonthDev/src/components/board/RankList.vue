<script setup lang="ts">
import { computed } from 'vue'
import { formatTokens } from '../../utils/number'
import type { RankItem } from '../../mock/board'

const props = defineProps<{
  items: RankItem[]
  suffix?: string
  format?: (value: number) => string
}>()

const max = computed(() => Math.max(...props.items.map((item) => item.value)) || 1)

function display(value: number) {
  return props.format ? props.format(value) : formatTokens(value)
}
</script>

<template>
  <ol class="rank">
    <li v-for="(item, index) in items" :key="item.name" class="rank__item">
      <span class="rank__index" :class="{ 'is-top': index === 0 }">{{ index + 1 }}</span>
      <div class="rank__main">
        <div class="rank__row">
          <span class="rank__name">{{ item.name }}</span>
          <span class="rank__value">
            {{ display(item.value) }}<template v-if="suffix"> {{ suffix }}</template>
          </span>
        </div>
        <div class="rank__bar">
          <span
            class="rank__fill"
            :class="{ 'is-top': index === 0 }"
            :style="{ width: `${(item.value / max) * 100}%` }"
          />
        </div>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.rank {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: none;
}

.rank::-webkit-scrollbar {
  display: none;
}

.rank__item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.rank__index {
  flex-shrink: 0;
  width: 12px;
  padding-top: 0;
  color: var(--text-subtle);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.4;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.rank__index.is-top {
  color: var(--accent);
}

.rank__main {
  flex: 1;
  min-width: 0;
}

.rank__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.rank__name {
  min-width: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 12px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rank__value {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.rank__bar {
  height: 3px;
  margin-top: 2px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--surface-hover);
}

.rank__fill {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--accent);
}

.rank__fill.is-top {
  background: var(--accent);
}
</style>
