<script setup lang="ts">
/** 圆角矩形单选按钮组：外观像分段选择器，语义等同 radio。 */
interface ChipOption {
  label: string
  value: string
}

withDefaults(
  defineProps<{
    options: ChipOption[]
    disabled?: boolean
  }>(),
  {
    disabled: false,
  },
)

const model = defineModel<string>({ default: '' })
</script>

<template>
  <div class="ui-chip-radio" role="radiogroup">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      role="radio"
      class="ui-chip-radio__item"
      :class="{ 'is-active': model === option.value }"
      :aria-checked="model === option.value"
      :disabled="disabled"
      @click="model = option.value"
    >
      {{ option.label }}
    </button>
  </div>
</template>

<style scoped>
.ui-chip-radio {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ui-chip-radio__item {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.ui-chip-radio__item:hover:not(:disabled) {
  border-color: var(--border-strong);
  color: var(--text);
}

.ui-chip-radio__item.is-active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-text);
  font-weight: 600;
}

.ui-chip-radio__item:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.ui-chip-radio__item:disabled {
  color: var(--text-disabled);
  cursor: default;
  opacity: 0.6;
}

@media (prefers-reduced-motion: reduce) {
  .ui-chip-radio__item {
    transition: none;
  }
}
</style>
