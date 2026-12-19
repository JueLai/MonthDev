<script setup lang="ts">
interface RadioOption {
  label: string
  value: string
}

withDefaults(
  defineProps<{
    options: RadioOption[]
    disabled?: boolean
  }>(),
  {
    disabled: false,
  },
)

const model = defineModel<string>()
</script>

<template>
  <div class="ui-radio-group" role="radiogroup">
    <label
      v-for="option in options"
      :key="option.value"
      class="ui-radio"
      :class="{ 'is-disabled': disabled }"
    >
      <input
        class="ui-radio__input"
        type="radio"
        :value="option.value"
        :checked="model === option.value"
        :disabled="disabled"
        @change="model = option.value"
      />
      <span class="ui-radio__dot" :class="{ 'is-checked': model === option.value }" />
      <span class="ui-radio__label">{{ option.label }}</span>
    </label>
  </div>
</template>

<style scoped>
.ui-radio-group {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}

.ui-radio {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--text);
  font-size: 14px;
  line-height: 1.6;
  cursor: pointer;
}

.ui-radio.is-disabled {
  color: var(--text-disabled);
  cursor: default;
}

.ui-radio__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.ui-radio__dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  background: var(--surface);
}

.ui-radio__dot.is-checked {
  border-color: var(--solid-bg);
  background: var(--solid-bg);
}

.ui-radio__dot.is-checked::after {
  content: '';
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--surface);
}

.ui-radio__input:focus-visible + .ui-radio__dot {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
