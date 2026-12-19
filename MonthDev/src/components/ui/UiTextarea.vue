<script setup lang="ts">
withDefaults(
  defineProps<{
    placeholder?: string
    rows?: number
    disabled?: boolean
  }>(),
  {
    placeholder: '',
    rows: 4,
    disabled: false,
  },
)

const model = defineModel<string>({ default: '' })
</script>

<template>
  <textarea
    v-model="model"
    class="ui-textarea"
    :rows="rows"
    :placeholder="placeholder"
    :disabled="disabled"
  />
</template>

<style scoped>
.ui-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.6;
  resize: vertical;
  transition:
    border-color 150ms ease,
    background-color 150ms ease;
}

.ui-textarea::placeholder {
  color: var(--text-subtle);
}

.ui-textarea:hover:not(:disabled) {
  border-color: var(--border-strong);
}

.ui-textarea:focus {
  outline: none;
  border-color: var(--accent);
}

.ui-textarea:disabled {
  background: var(--surface-muted);
  color: var(--text-disabled);
  cursor: default;
}

@media (prefers-reduced-motion: reduce) {
  .ui-textarea {
    transition: none;
  }
}
</style>
