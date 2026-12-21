<script setup lang="ts">
import { Minus, Plus } from 'lucide-vue-next'

const props = withDefaults(
  defineProps<{
    min?: number
    max?: number
    step?: number
    disabled?: boolean
  }>(),
  {
    step: 1,
    disabled: false,
  },
)

const model = defineModel<number>({ default: 0 })

function clamp(value: number) {
  const min = props.min ?? -Infinity
  const max = props.max ?? Infinity
  return Math.min(Math.max(value, min), max)
}

function stepBy(delta: number) {
  model.value = clamp((model.value ?? 0) + delta * (props.step ?? 1))
}

function handleInput(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  model.value = Number.isNaN(value) ? clamp(0) : clamp(value)
}
</script>

<template>
  <div class="ui-number" :class="{ 'is-disabled': disabled }">
    <button
      type="button"
      class="ui-number__step"
      :disabled="disabled || model <= (min ?? -Infinity)"
      aria-label="减少"
      @click="stepBy(-1)"
    >
      <Minus :size="13" />
    </button>
    <input
      class="ui-number__input"
      type="number"
      :value="model"
      :min="min"
      :max="max"
      :step="step"
      :disabled="disabled"
      autocomplete="off"
      @input="handleInput"
    />
    <button
      type="button"
      class="ui-number__step"
      :disabled="disabled || model >= (max ?? Infinity)"
      aria-label="增加"
      @click="stepBy(1)"
    >
      <Plus :size="13" />
    </button>
  </div>
</template>

<style scoped>
.ui-number {
  display: inline-flex;
  align-items: center;
  height: 30px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  transition: border-color 150ms ease;
}

.ui-number:hover:not(.is-disabled) {
  border-color: var(--border-strong);
}

.ui-number:focus-within {
  border-color: var(--accent);
}

.ui-number.is-disabled {
  background: var(--surface-muted);
}

.ui-number__step {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 100%;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ui-number__step:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.ui-number__step:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.ui-number__input {
  width: 64px;
  height: 100%;
  box-sizing: border-box;
  padding: 0 4px;
  border: none;
  border-left: 1px solid var(--border);
  border-right: 1px solid var(--border);
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
  text-align: center;
  appearance: textfield;
  -moz-appearance: textfield;
}

.ui-number__input::-webkit-outer-spin-button,
.ui-number__input::-webkit-inner-spin-button {
  margin: 0;
  appearance: none;
}

.ui-number__input:focus {
  outline: none;
}

@media (prefers-reduced-motion: reduce) {
  .ui-number,
  .ui-number__step {
    transition: none;
  }
}
</style>
