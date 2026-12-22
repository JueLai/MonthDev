<script setup lang="ts">
import { ArrowDownLeft, ArrowUpRight, Plus, Trash2 } from 'lucide-vue-next'
import type { CompareOp, Protocol, Step } from '../../api/apiTests'
import UiInput from '../ui/UiInput.vue'
import UiNumberInput from '../ui/UiNumberInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiTextarea from '../ui/UiTextarea.vue'

const props = defineProps<{
  protocol: Protocol
}>()

const model = defineModel<Step[]>({ default: () => [] })

const ops = [
  { value: 'eq', label: '等于' },
  { value: 'ne', label: '不等于' },
  { value: 'exists', label: '存在' },
  { value: 'contains', label: '包含' },
]

function addSend() {
  model.value = [...model.value, { type: 'send', text: '' }]
}

function addExpect() {
  model.value = [
    ...model.value,
    { type: 'expect', timeout: 3000, json: '$.' },
  ]
}

function remove(index: number) {
  model.value = model.value.filter((_, position) => position !== index)
}
</script>

<template>
  <div class="steps">
    <div v-for="(step, index) in model" :key="index" class="steps__item">
      <header class="steps__head">
        <span class="steps__kind">
          <ArrowUpRight v-if="step.type === 'send'" :size="13" />
          <ArrowDownLeft v-else :size="13" />
          {{ step.type === 'send' ? '发送' : '期望' }}
        </span>
        <button type="button" class="steps__remove" title="删除步骤" @click="remove(index)">
          <Trash2 :size="13" />
        </button>
      </header>

      <UiTextarea v-if="step.type === 'send'" v-model="step.text" :rows="2" placeholder="发送内容" />

      <div v-else class="steps__grid">
        <label class="steps__field">
          <span>超时</span>
          <UiNumberInput
            :model-value="step.timeout ?? 3000"
            :min="100"
            :step="500"
            @update:model-value="step.timeout = $event"
          />
        </label>
        <label v-if="props.protocol === 'sse'" class="steps__field">
          <span>事件名</span>
          <UiInput
            :model-value="step.event ?? ''"
            placeholder="message"
            @update:model-value="step.event = $event"
          />
        </label>
        <label class="steps__field">
          <span>JSON 路径</span>
          <UiInput
            :model-value="step.json ?? ''"
            placeholder="$.type"
            @update:model-value="step.json = $event"
          />
        </label>
        <label class="steps__field">
          <span>比较</span>
          <UiSelect menu-class="apitest-menu"
            :model-value="step.op ?? 'eq'"
            :options="ops"
            @update:model-value="step.op = ($event || 'eq') as CompareOp"
          />
        </label>
        <label class="steps__field">
          <span>期望值</span>
          <UiInput
            :model-value="String(step.value ?? '')"
            placeholder="值"
            @update:model-value="step.value = $event"
          />
        </label>
        <label class="steps__field steps__field--wide">
          <span>包含文本</span>
          <UiInput
            :model-value="step.data_contains ?? ''"
            placeholder="文本"
            @update:model-value="step.data_contains = $event"
          />
        </label>
      </div>
    </div>

    <div class="steps__actions">
      <button v-if="props.protocol === 'ws'" type="button" class="steps__add" @click="addSend">
        <Plus :size="12" />
        发送
      </button>
      <button type="button" class="steps__add" @click="addExpect">
        <Plus :size="12" />
        期望
      </button>
    </div>
  </div>
</template>

<style scoped>
.steps {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.steps__item {
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 0;
  background: var(--bg);
}

.steps__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 22px;
  margin-bottom: 6px;
}

.steps__kind {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
}

.steps__remove {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.steps__remove:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.steps__grid {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(120px, 1fr) minmax(120px, 1fr);
  gap: 8px;
}

.steps__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  color: var(--text-muted);
  font-size: 11.5px;
}

.steps__field--wide {
  grid-column: span 3;
}

.steps__field :deep(.ui-select) {
  width: 100%;
  min-width: 0;
}

.steps__actions {
  display: flex;
  gap: 8px;
}

.steps__add {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.steps__add:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
