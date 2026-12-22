<script setup lang="ts">
import { ref } from 'vue'
import { Search } from 'lucide-vue-next'
import { NAV_ENGINES, useNavStore } from '../../stores/nav'
import type { NavEngineId } from '../../stores/nav'

const store = useNavStore()

const query = ref('')
const input = ref<HTMLInputElement | null>(null)

function focus(): void {
  input.value?.focus()
  input.value?.select()
}

function submit(): void {
  const text = query.value.trim()
  if (!text) return

  const url = store.isUrlLike(text) ? store.normalizeUrl(text) : store.buildSearchUrl(text)
  if (!url) return

  window.open(url, '_blank', 'noopener,noreferrer')
  query.value = ''
  input.value?.blur()
}

function pickEngine(id: NavEngineId): void {
  store.setEngine(id)
  input.value?.focus()
}

defineExpose({ focus })
</script>

<template>
  <div class="nav-search">
    <div class="nav-search__box">
      <Search :size="15" class="nav-search__icon" />
      <input
        ref="input"
        v-model="query"
        class="nav-search__input"
        type="text"
        placeholder="搜索，或直接输入网址"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        aria-label="搜索或输入网址"
        @keydown.enter="submit"
      />
      <button type="button" class="nav-search__go" @click="submit">搜索</button>
    </div>

    <div class="nav-search__engines" role="tablist" aria-label="搜索引擎">
      <button
        v-for="item in NAV_ENGINES"
        :key="item.id"
        type="button"
        role="tab"
        class="nav-search__engine"
        :class="{ 'is-active': store.engine === item.id }"
        :aria-selected="store.engine === item.id"
        @click="pickEngine(item.id)"
      >
        {{ item.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.nav-search {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  width: 100%;
  max-width: 560px;
}

.nav-search__box {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 38px;
  padding: 0 6px 0 12px;
  border: 1px solid var(--glass-border);
  border-radius: 11px;
  background: var(--glass-bg);
  box-shadow: var(--glass-shadow);
  -webkit-backdrop-filter: blur(14px) saturate(1.4);
  backdrop-filter: blur(14px) saturate(1.4);
  transition:
    border-color 150ms ease,
    background-color 150ms ease;
}

.nav-search__box:focus-within {
  border-color: var(--accent-line);
  background: var(--glass-bg-hover);
}

.nav-search__icon {
  flex-shrink: 0;
  color: var(--text-subtle);
}

.nav-search__input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  outline: none;
}

.nav-search__input::placeholder {
  color: var(--text-subtle);
}

.nav-search__go {
  flex-shrink: 0;
  height: 28px;
  padding: 0 13px;
  border: none;
  border-radius: 8px;
  background: var(--solid-bg);
  color: var(--solid-text);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.nav-search__go:hover {
  background: var(--solid-bg-hover);
}

.nav-search__engines {
  display: flex;
  gap: 3px;
  padding: 2px;
  border: 1px solid var(--glass-border);
  border-radius: 8px;
  background: var(--glass-bg);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
}

.nav-search__engine {
  height: 22px;
  padding: 0 11px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.nav-search__engine:hover {
  color: var(--text);
}

.nav-search__engine.is-active {
  background: var(--solid-bg);
  color: var(--solid-text);
}

.nav-search__engine:focus-visible,
.nav-search__go:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .nav-search__box,
  .nav-search__go,
  .nav-search__engine {
    transition: none;
  }
}
</style>
