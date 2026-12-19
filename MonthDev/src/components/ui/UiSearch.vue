<script setup lang="ts">
import { Search, X } from 'lucide-vue-next'

withDefaults(
  defineProps<{
    placeholder?: string
    disabled?: boolean
  }>(),
  {
    placeholder: '搜索',
    disabled: false,
  },
)

const model = defineModel<string>({ default: '' })
</script>

<template>
  <div class="ui-search" :class="{ 'is-disabled': disabled }">
    <Search class="ui-search__icon" :size="15" />
    <input
      v-model="model"
      class="ui-search__input"
      type="search"
      :placeholder="placeholder"
      :disabled="disabled"
    />
    <button
      v-if="model"
      type="button"
      class="ui-search__clear"
      aria-label="清除"
      :disabled="disabled"
      @click="model = ''"
    >
      <X :size="13" />
    </button>
  </div>
</template>

<style scoped>
.ui-search {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 260px;
  height: 30px;
  box-sizing: border-box;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  transition: border-color 150ms ease;
}

.ui-search:hover:not(.is-disabled) {
  border-color: var(--border-strong);
}

.ui-search:focus-within {
  border-color: var(--accent);
}

.ui-search.is-disabled {
  background: var(--surface-muted);
}

.ui-search__icon {
  flex-shrink: 0;
  color: var(--text-subtle);
}

.ui-search__input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
}

.ui-search__input::-webkit-search-cancel-button {
  appearance: none;
}

.ui-search__input::placeholder {
  color: var(--text-subtle);
}

.ui-search__input:focus {
  outline: none;
}

.ui-search__input:disabled {
  color: var(--text-disabled);
}

.ui-search__clear {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ui-search__clear:hover {
  background: var(--surface-hover);
  color: var(--text);
}

@media (prefers-reduced-motion: reduce) {
  .ui-search,
  .ui-search__clear {
    transition: none;
  }
}
</style>
