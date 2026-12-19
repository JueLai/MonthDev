<script setup lang="ts">
import { ref } from 'vue'
import { Eye, EyeOff } from 'lucide-vue-next'

withDefaults(
  defineProps<{
    placeholder?: string
    disabled?: boolean
  }>(),
  {
    placeholder: '请输入密码',
    disabled: false,
  },
)

const model = defineModel<string>({ default: '' })
const visible = ref(false)
</script>

<template>
  <div class="ui-password" :class="{ 'is-disabled': disabled }">
    <input
      v-model="model"
      class="ui-password__input"
      :type="visible ? 'text' : 'password'"
      :placeholder="placeholder"
      :disabled="disabled"
      autocomplete="off"
    />
    <button
      type="button"
      class="ui-password__toggle"
      :aria-label="visible ? '隐藏密码' : '显示密码'"
      :disabled="disabled"
      @click="visible = !visible"
    >
      <EyeOff v-if="visible" :size="14" />
      <Eye v-else :size="14" />
    </button>
  </div>
</template>

<style scoped>
.ui-password {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 240px;
  height: 30px;
  box-sizing: border-box;
  padding: 0 6px 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  transition: border-color 150ms ease;
}

.ui-password:hover:not(.is-disabled) {
  border-color: var(--border-strong);
}

.ui-password:focus-within {
  border-color: var(--accent);
}

.ui-password.is-disabled {
  background: var(--surface-muted);
}

.ui-password__input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
}

.ui-password__input::placeholder {
  color: var(--text-subtle);
}

.ui-password__input:focus {
  outline: none;
}

.ui-password__input:disabled {
  color: var(--text-disabled);
}

.ui-password__toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ui-password__toggle:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.ui-password__toggle:disabled {
  color: var(--text-disabled);
  cursor: default;
}

@media (prefers-reduced-motion: reduce) {
  .ui-password,
  .ui-password__toggle {
    transition: none;
  }
}
</style>
