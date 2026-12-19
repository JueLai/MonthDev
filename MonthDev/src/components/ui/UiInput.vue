<script setup lang="ts">
withDefaults(
  defineProps<{
    placeholder?: string
    type?: string
    disabled?: boolean
  }>(),
  {
    placeholder: '',
    type: 'text',
    disabled: false,
  },
)

const model = defineModel<string>({ default: '' })
</script>

<template>
  <input
    v-model="model"
    class="ui-input"
    :type="type"
    :placeholder="placeholder"
    :disabled="disabled"
  />
</template>

<style scoped>
.ui-input {
  width: 100%;
  height: 30px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.6;
  transition:
    border-color 150ms ease,
    background-color 150ms ease;
}

.ui-input::placeholder {
  color: var(--text-subtle);
}

.ui-input:hover:not(:disabled) {
  border-color: var(--border-strong);
}

.ui-input:focus:not(:disabled) {
  outline: none;
  border-color: var(--accent);
}

.ui-input:disabled {
  background: var(--surface-muted);
  color: var(--text-disabled);
  cursor: default;
}

@media (prefers-reduced-motion: reduce) {
  .ui-input {
    transition: none;
  }
}
</style>
