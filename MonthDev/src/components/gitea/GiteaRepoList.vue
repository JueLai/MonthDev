<script setup lang="ts">
import { Lock } from 'lucide-vue-next'
import type { GiteaRepo } from '../../api/gitea'
import { formatRelativeTime } from '../../utils/time'
import UiAvatar from '../ui/UiAvatar.vue'

defineProps<{
  repos: GiteaRepo[]
  active: string
  loading: boolean
}>()

const emit = defineEmits<{
  (event: 'select', repo: GiteaRepo): void
}>()
</script>

<template>
  <div class="repo-list">
    <p v-if="loading" class="repo-list__state">加载中…</p>
    <p v-else-if="!repos.length" class="repo-list__state">没有匹配的仓库</p>

    <template v-else>
      <button
        v-for="repo in repos"
        :key="repo.id"
        type="button"
        class="repo-list__item"
        :class="{ 'is-active': repo.full_name === active }"
        @click="emit('select', repo)"
      >
        <UiAvatar :src="repo.avatar_url" :name="repo.name" :size="26" />
        <span class="repo-list__body">
          <span class="repo-list__name">
            <Lock v-if="repo.private" :size="11" class="repo-list__lock" />
            {{ repo.full_name }}
          </span>
          <span class="repo-list__meta">
            <span v-if="repo.language" class="repo-list__lang">{{ repo.language }}</span>
            <span>{{ formatRelativeTime(repo.updated_at) }}</span>
          </span>
        </span>
      </button>
    </template>
  </div>
</template>

<style scoped>
.repo-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  padding: 4px;
}

.repo-list__state {
  margin: 0;
  padding: 16px 8px;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}

.repo-list__item {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.repo-list__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.repo-list__item:hover {
  background: var(--surface-hover);
}

.repo-list__item.is-active {
  background: var(--surface-active);
}

.repo-list__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.repo-list__name {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-list__lock {
  flex-shrink: 0;
  color: var(--text-muted);
}

.repo-list__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-subtle);
  font-size: 11px;
}

.repo-list__lang {
  color: var(--text-muted);
}

@media (prefers-reduced-motion: reduce) {
  .repo-list__item {
    transition: none;
  }
}
</style>
