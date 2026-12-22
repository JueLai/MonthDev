<script setup lang="ts">
import { Plus, Trash2 } from 'lucide-vue-next'
import type { Assertion, CompareOp } from '../../api/apiTests'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'

const model = defineModel<Assertion[]>({ default: () => [] })

const types = [
  { value: 'status', label: '状态码' },
  { value: 'json', label: 'JSON' },
  { value: 'body', label: '响应体' },
  { value: 'header', label: '响应头' },
  { value: 'time', label: '耗时' },
]

const ops = [
  { value: 'eq', label: '等于' },
  { value: 'ne', label: '不等于' },
  { value: 'exists', label: '存在' },
  { value: 'contains', label: '包含' },
  { value: 'gt', label: '大于' },
  { value: 'lt', label: '小于' },
]

function blank(): Assertion {
  return { type: 'status', op: 'eq', value: 200 }
}

function changeType(item: Assertion, value?: string) {
  const type = (value || 'status') as Assertion['type']
  item.type = type
  item.op = type === 'time' ? 'lt' : 'eq'
  item.path = type === 'json' ? '$.' : ''
  item.name = 'Content-Type'
  if (type === 'time') item.value = 500
  else if (type === 'status') item.value = 200
  else item.value = ''
}

function add() {
  model.value = [...model.value, blank()]
}

function remove(index: number) {
  model.value = model.value.filter((_, position) => position !== index)
}

function updateOp(item: Assertion, value?: string) {
  item.op = (value || 'eq') as CompareOp
}
</script>

<template>
  <div class="assert">
    <div v-if="model.length" class="assert__head">
      <span>类型</span>
      <span>比较</span>
      <span>目标</span>
      <span>期望值</span>
      <span />
    </div>

    <div v-for="(item, index) in model" :key="index" class="assert__row">
      <UiSelect menu-class="apitest-menu"
        :model-value="item.type"
        :options="types"
        @update:model-value="changeType(item, $event)"
      />
      <UiSelect menu-class="apitest-menu"
        :model-value="item.op ?? 'eq'"
        :options="ops"
        @update:model-value="updateOp(item, $event)"
      />

      <UiInput
        v-if="item.type === 'json'"
        :model-value="item.path ?? ''"
        placeholder="$.data.id"
        @update:model-value="item.path = $event"
      />
      <UiInput
        v-else-if="item.type === 'header'"
        :model-value="item.name ?? ''"
        placeholder="Content-Type"
        @update:model-value="item.name = $event"
      />
      <span v-else class="assert__hint">
        {{ item.type === 'body' ? '响应文本' : item.type === 'time' ? '毫秒' : 'HTTP' }}
      </span>

      <UiInput
        v-if="item.op !== 'exists'"
        :model-value="String(item.value ?? '')"
        placeholder="期望值"
        @update:model-value="item.value = $event"
      />
      <span v-else class="assert__hint">存在即可</span>

      <button type="button" class="assert__remove" title="删除断言" @click="remove(index)">
        <Trash2 :size="13" />
      </button>
    </div>

    <button type="button" class="assert__add" @click="add">
      <Plus :size="12" />
      添加断言
    </button>
  </div>
</template>

<style scoped>
.assert {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.assert__head,
.assert__row {
  display: grid;
  grid-template-columns: 100px 88px minmax(110px, 1fr) minmax(110px, 1fr) 26px;
  gap: 6px;
  align-items: center;
}

.assert__head {
  padding: 0 2px;
  color: var(--text-muted);
  font-size: 11.5px;
}

.assert__row :deep(.ui-select) {
  width: 100%;
  min-width: 0;
}

.assert__hint {
  padding: 0 4px;
  color: var(--text-subtle);
  font-size: 12px;
  white-space: nowrap;
}

.assert__remove,
.assert__add {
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

.assert__remove {
  width: 26px;
  height: 30px;
}

.assert__remove:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.assert__add {
  align-self: flex-start;
  height: 24px;
  padding: 0 6px;
}

.assert__add:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
