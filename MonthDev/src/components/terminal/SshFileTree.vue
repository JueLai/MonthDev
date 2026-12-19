<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ChevronRight, RefreshCw } from 'lucide-vue-next'
import FileTypeIcon from '../editor/FileTypeIcon.vue'
import { getErrorMessage } from '../../api/client'
import { listSshFiles, type SshFileEntry } from '../../api/terminal'

const props = withDefaults(
  defineProps<{
    projectId: string
    sessionId: string
    path?: string
    depth?: number
    root?: boolean
    width?: number
    /** 跳过后端短缓存，用于手动刷新 */
    force?: boolean
  }>(),
  {
    path: '',
    depth: 0,
    root: false,
    width: 230,
    force: false,
  },
)

const entries = ref<SshFileEntry[]>([])
const truncated = ref(false)
const loading = ref(false)
const error = ref('')
const expanded = ref<Set<string>>(new Set())
const version = ref(0)

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await listSshFiles(props.projectId, props.sessionId, props.path, props.force)
    entries.value = data.entries
    truncated.value = data.truncated
  } catch (err) {
    entries.value = []
    truncated.value = false
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

function toggle(entry: SshFileEntry) {
  const next = new Set(expanded.value)
  if (next.has(entry.path)) next.delete(entry.path)
  else next.add(entry.path)
  expanded.value = next
}

function refresh() {
  version.value += 1
}

function rowStyle(depth: number) {
  const images: string[] = []
  const positions: string[] = []
  const sizes: string[] = []

  for (let level = 0; level < depth; level += 1) {
    images.push('linear-gradient(var(--border-strong), var(--border-strong))')
    positions.push(`${14 + level * 13}px 0`)
    sizes.push('1px 100%')
  }

  return {
    paddingLeft: `${8 + depth * 13}px`,
    backgroundImage: images.length ? images.join(', ') : undefined,
    backgroundPosition: positions.length ? positions.join(', ') : undefined,
    backgroundSize: sizes.length ? sizes.join(', ') : undefined,
    backgroundRepeat: images.length ? 'no-repeat' : undefined,
  }
}

onMounted(() => {
  if (!props.root) load()
})
</script>

<template>
  <div v-if="root" class="ssh-tree" :style="{ width: `${width}px` }">
    <header class="ssh-tree__head">
      <span class="ssh-tree__title">远程文件</span>
      <button class="ssh-tree__refresh" type="button" title="刷新" @click="refresh">
        <RefreshCw :size="13" />
      </button>
    </header>
    <div class="ssh-tree__body">
      <SshFileTree
        :key="version"
        :project-id="projectId"
        :session-id="sessionId"
        :path="path"
        :depth="0"
        :force="version > 0"
      />
    </div>
  </div>

  <ul v-else class="ssh-tree__list">
    <li v-if="loading" class="ssh-tree__state">加载中…</li>
    <li v-else-if="error" class="ssh-tree__state is-error">
      {{ error }}
      <button class="ssh-tree__retry" type="button" @click="load">重试</button>
    </li>
    <li v-else-if="!entries.length" class="ssh-tree__state">空目录</li>

    <li v-for="entry in entries" :key="entry.path">
      <button
        v-if="entry.type === 'directory'"
        type="button"
        class="ssh-tree__item"
        :style="rowStyle(depth)"
        :title="entry.path"
        @click="toggle(entry)"
      >
        <ChevronRight
          class="ssh-tree__chevron"
          :class="{ 'is-open': expanded.has(entry.path) }"
          :size="13"
        />
        <FileTypeIcon
          :name="entry.name"
          type="directory"
          :expanded="expanded.has(entry.path)"
        />
        <span class="ssh-tree__name">{{ entry.name }}</span>
      </button>

      <div v-else class="ssh-tree__item is-file" :style="rowStyle(depth)" :title="entry.path">
        <span class="ssh-tree__dot-slot" aria-hidden="true" />
        <FileTypeIcon :name="entry.name" />
        <span class="ssh-tree__name">{{ entry.name }}</span>
      </div>

      <SshFileTree
        v-if="entry.type === 'directory' && expanded.has(entry.path)"
        :project-id="projectId"
        :session-id="sessionId"
        :path="entry.path"
        :depth="depth + 1"
      />
    </li>

    <li v-if="truncated && !loading && !error" class="ssh-tree__state">
      条目过多，仅显示前 1000 项
    </li>
  </ul>
</template>

<style scoped>
.ssh-tree {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  width: 230px;
  min-width: 0;
  border-right: 1px solid var(--border);
  background: var(--bg);
}

.ssh-tree__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 32px;
  padding: 0 6px 0 10px;
  border-bottom: 1px solid var(--border);
}

.ssh-tree__title {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.ssh-tree__refresh {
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
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ssh-tree__refresh:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.ssh-tree__body {
  flex: 1;
  min-height: 0;
  padding: 6px 0;
  overflow: auto;
}

.ssh-tree__list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.ssh-tree__item {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding-top: 4px;
  padding-right: 8px;
  padding-bottom: 4px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  text-align: left;
}

button.ssh-tree__item {
  cursor: pointer;
  transition: background-color 150ms ease;
}

button.ssh-tree__item:hover {
  background: var(--surface-hover);
}

.ssh-tree__chevron {
  flex-shrink: 0;
  color: var(--text-muted);
  transition: transform 150ms ease;
}

.ssh-tree__chevron.is-open {
  transform: rotate(90deg);
}

.ssh-tree__dot-slot {
  flex-shrink: 0;
  width: 13px;
}

.ssh-tree__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ssh-tree__state {
  padding: 8px 10px;
  color: var(--text-subtle);
  font-size: 12px;
}

.ssh-tree__state.is-error {
  color: var(--danger);
}

.ssh-tree__retry {
  margin-left: 6px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

@media (prefers-reduced-motion: reduce) {
  .ssh-tree__chevron,
  button.ssh-tree__item,
  .ssh-tree__refresh {
    transition: none;
  }
}
</style>
