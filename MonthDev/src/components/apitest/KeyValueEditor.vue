<script setup lang="ts">
import { ref, watch } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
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

function build(value: Record<string, string>): Row[] {
  return Object.entries(value ?? {}).map(([key, item]) => ({ key, value: item }))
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

function add() {
  rows.value = [...rows.value, { key: '', value: '' }]
}

function remove(index: number) {
  rows.value = rows.value.filter((_, position) => position !== index)
  sync()
}
</script>

<template>
  <div class="kv">
    <div v-for="(row, index) in rows" :key="index" class="kv__row">
      <UiInput v-model="row.key" :placeholder="keyPlaceholder" @update:model-value="sync" />
      <UiInput v-model="row.value" :placeholder="valuePlaceholder" @update:model-value="sync" />
      <button type="button" class="kv__remove" title="删除" @click="remove(index)">
        <Trash2 :size="13" />
      </button>
    </div>
    <button type="button" class="kv__add" @click="add">
      <Plus :size="12" />
      添加一行
    </button>
  </div>
</template>

<style scoped>
.kv {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kv__row {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(160px, 2fr) 26px;
  gap: 6px;
  align-items: center;
}

.kv__remove,
.kv__add {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.kv__remove {
  width: 26px;
  height: 30px;
}

.kv__remove:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.kv__add {
  align-self: flex-start;
  height: 24px;
  padding: 0 6px;
}

.kv__add:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
