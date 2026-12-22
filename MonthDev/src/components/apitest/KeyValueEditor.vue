<script setup lang="ts">
import { ref, watch } from 'vue'
import { Trash2 } from 'lucide-vue-next'
import UiInput from '../ui/UiInput.vue'

const props = withDefaults(
  defineProps<{
    modelValue: Record<string, string>
    keyPlaceholder?: string
    valuePlaceholder?: string
  }>(),
  {
    keyPlaceholder: '名称',
    valuePlaceholder: '值',
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: Record<string, string>): void
}>()

interface Row {
  key: string
  value: string
}

const rows = ref<Row[]>([])

/** 末尾总留一行空行：没有内容时默认也显示一行，方便直接开填 */
function build(value: Record<string, string>): Row[] {
  const list = Object.entries(value ?? {}).map(([key, item]) => ({ key, value: item }))
  list.push({ key: '', value: '' })
  return list
}

watch(
  () => props.modelValue,
  (value) => {
    const next = build(value)
    if (JSON.stringify(next) !== JSON.stringify(rows.value)) rows.value = next
  },
  { deep: true, immediate: true },
)

function sync() {
  const next: Record<string, string> = {}
  for (const row of rows.value) {
    if (row.key.trim()) next[row.key.trim()] = row.value
  }
  emit('update:modelValue', next)
}

function remove(index: number) {
  const next = rows.value.filter((_, position) => position !== index)
  rows.value = next.length ? next : [{ key: '', value: '' }]
  sync()
}
</script>

<template>
  <div class="kv">
    <div v-for="(row, index) in rows" :key="index" class="kv__row">
      <UiInput v-model="row.key" :placeholder="keyPlaceholder" @update:model-value="sync" />
      <UiInput v-model="row.value" :placeholder="valuePlaceholder" @update:model-value="sync" />
      <button
        v-if="index < rows.length - 1"
        type="button"
        class="kv__remove"
        title="删除"
        @click="remove(index)"
      >
        <Trash2 :size="13" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.kv {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kv__row {
  position: relative;
  display: grid;
  /* 两列铺满整行：删除按钮悬停叠在值输入框右端，不再为它预留列宽 */
  grid-template-columns: minmax(120px, 1fr) minmax(160px, 2fr);
  gap: 6px;
  align-items: center;
}

.kv__remove {
  position: absolute;
  top: 50%;
  right: 3px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  opacity: 0;
  pointer-events: none;
  cursor: pointer;
  transform: translateY(-50%);
  transition: opacity 120ms ease, background-color 120ms ease;
}

.kv__row:hover .kv__remove,
.kv__row:focus-within .kv__remove {
  opacity: 1;
  pointer-events: auto;
}

.kv__remove:hover {
  background: var(--danger-soft);
  color: var(--danger);
}
</style>
