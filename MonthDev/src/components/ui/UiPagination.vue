<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import UiSelect from './UiSelect.vue'

const props = withDefaults(
  defineProps<{
    total: number
    pageSizes?: number[]
    disabled?: boolean
  }>(),
  {
    pageSizes: () => [10, 20, 50],
    disabled: false,
  },
)

const page = defineModel<number>({ default: 1 })
const pageSize = defineModel<number>('pageSize', { default: 10 })

type PageItem = number | 'ellipsis-start' | 'ellipsis-end'

const gotoValue = ref('')
const pageCount = computed(() => Math.max(1, props.total))
const current = computed(() => Math.min(Math.max(1, page.value), pageCount.value))
const sizeOptions = computed(() =>
  props.pageSizes.map((size) => ({ label: `每页 ${size} 条`, value: String(size) })),
)

const pages = computed<PageItem[]>(() => {
  const total = pageCount.value
  const active = current.value

  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1)

  const items: PageItem[] = [1]
  const start = Math.max(2, active - 1)
  const end = Math.min(total - 1, active + 1)

  if (start > 2) items.push('ellipsis-start')
  for (let index = start; index <= end; index += 1) items.push(index)
  if (end < total - 1) items.push('ellipsis-end')
  items.push(total)

  return items
})

function go(value: number) {
  if (props.disabled) return
  page.value = Math.min(Math.max(1, value), pageCount.value)
}

function handleSizeChange(value: string | undefined) {
  if (!value) return

  const size = Number(value)
  if (Number.isNaN(size)) return

  pageSize.value = size
  go(1)
}

function commitGoto() {
  const value = Number(gotoValue.value)
  gotoValue.value = ''

  if (!Number.isFinite(value) || value < 1) return
  go(Math.floor(value))
}
</script>

<template>
  <div class="ui-pagination">
    <UiSelect
      style="width: 128px; min-width: 128px"
      :model-value="String(pageSize)"
      :options="sizeOptions"
      :disabled="disabled"
      placement="top"
      @update:model-value="handleSizeChange"
    />

    <div class="ui-pagination__pages">
      <button
        type="button"
        class="ui-pagination__arrow"
        :disabled="disabled || current <= 1"
        aria-label="上一页"
        @click="go(current - 1)"
      >
        <ChevronLeft :size="14" />
      </button>

      <template v-for="(item, index) in pages" :key="`${item}-${index}`">
        <span v-if="typeof item !== 'number'" class="ui-pagination__ellipsis">...</span>
        <button
          v-else
          type="button"
          class="ui-pagination__page"
          :class="{ 'is-active': item === current }"
          :disabled="disabled"
          :aria-current="item === current ? 'page' : undefined"
          @click="go(item)"
        >
          {{ item }}
        </button>
      </template>

      <button
        type="button"
        class="ui-pagination__arrow"
        :disabled="disabled || current >= pageCount"
        aria-label="下一页"
        @click="go(current + 1)"
      >
        <ChevronRight :size="14" />
      </button>
    </div>

    <div class="ui-pagination__goto">
      <span class="ui-pagination__goto-label">跳至</span>
      <input
        v-model="gotoValue"
        class="ui-pagination__goto-input"
        type="number"
        min="1"
        :max="pageCount"
        :disabled="disabled"
        aria-label="跳转页码"
        @keydown.enter="commitGoto"
        @blur="commitGoto"
      />
      <span class="ui-pagination__goto-label">页</span>
    </div>
  </div>
</template>

<style scoped>
.ui-pagination {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.ui-pagination__pages {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.ui-pagination__arrow,
.ui-pagination__page {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ui-pagination__arrow:hover:not(:disabled),
.ui-pagination__page:hover:not(:disabled) {
  background: var(--surface-hover);
}

.ui-pagination__page.is-active {
  min-width: 24px;
  height: 24px;
  padding: 0 4px;
  background: var(--solid-bg);
  color: var(--solid-text);
}

.ui-pagination__page.is-active:hover {
  background: var(--solid-bg);
}

.ui-pagination__arrow:disabled,
.ui-pagination__page:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.ui-pagination__ellipsis {
  padding: 0 4px;
  color: var(--text-subtle);
  font-size: 13px;
}

.ui-pagination__arrow:focus-visible,
.ui-pagination__page:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ui-pagination__goto {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ui-pagination__goto-label {
  color: var(--text-muted);
  font-size: 13px;
}

.ui-pagination__goto-input {
  width: 48px;
  height: 30px;
  box-sizing: border-box;
  padding: 0 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  text-align: center;
  appearance: textfield;
  -moz-appearance: textfield;
  transition: border-color 150ms ease;
}

.ui-pagination__goto-input::-webkit-outer-spin-button,
.ui-pagination__goto-input::-webkit-inner-spin-button {
  margin: 0;
  appearance: none;
}

.ui-pagination__goto-input:hover:not(:disabled) {
  border-color: var(--border-strong);
}

.ui-pagination__goto-input:focus {
  outline: none;
  border-color: var(--accent);
}

.ui-pagination__goto-input:disabled {
  background: var(--surface-muted);
  color: var(--text-disabled);
  cursor: default;
}

@media (prefers-reduced-motion: reduce) {
  .ui-pagination__arrow,
  .ui-pagination__page,
  .ui-pagination__goto-input {
    transition: none;
  }
}
</style>
