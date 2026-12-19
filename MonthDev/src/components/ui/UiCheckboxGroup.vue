<script setup lang="ts">
import { Check } from 'lucide-vue-next'

interface CheckboxOption {
  label: string
  value: string
}

withDefaults(
  defineProps<{
    options: CheckboxOption[]
    disabled?: boolean
  }>(),
  {
    disabled: false,
  },
)

const model = defineModel<string[]>({ default: () => [] })

function toggle(value: string) {
  const next = new Set(model.value ?? [])
  if (next.has(value)) next.delete(value)
  else next.add(value)
  model.value = [...next]
}
</script>

<template>
  <div class="ui-checkbox-group">
    <label
      v-for="option in options"
      :key="option.value"
      class="ui-checkbox"
      :class="{ 'is-disabled': disabled }"
    >
      <input
        class="ui-checkbox__input"
        type="checkbox"
        :value="option.value"
        :checked="model.includes(option.value)"
        :disabled="disabled"
        @change="toggle(option.value)"
      />
      <span
        class="ui-checkbox__box"
        :class="{ 'is-checked': model.includes(option.value) }"
        aria-hidden="true"
      >
        <Check v-if="model.includes(option.value)" :size="10" />
      </span>
      <span class="ui-checkbox__label">{{ option.label }}</span>
    </label>
  </div>
</template>

<style scoped>
.ui-checkbox-group {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}

.ui-checkbox {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--text);
  font-size: 14px;
  line-height: 1.6;
  cursor: pointer;
}

.ui-checkbox.is-disabled {
  color: var(--text-disabled);
  cursor: default;
}

.ui-checkbox__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.ui-checkbox__box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border: 1px solid var(--border-strong);
  border-radius: 3px;
  background: var(--surface);
  color: var(--solid-text);
}

.ui-checkbox__box.is-checked {
  border-color: var(--solid-bg);
  background: var(--solid-bg);
}

.ui-checkbox__input:focus-visible + .ui-checkbox__box {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
