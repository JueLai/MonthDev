<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronRight, Folder, FolderOpen, RefreshCw, Search } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import FileTypeIcon from '../editor/FileTypeIcon.vue'
import { getErrorMessage } from '../../api/client'
import { fetchTree } from '../../api/files'
import type { FileNode } from '../../types/editor'

const props = withDefaults(
  defineProps<{
    visible: boolean
    projectId: string
    /** 当前已选中的脚本文件路径 */
    selected?: string
  }>(),
  { selected: '' },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'select', path: string): void
}>()

interface Row {
  node: FileNode
  depth: number
}

const tree = ref<FileNode[]>([])
const loading = ref(false)
const error = ref('')
const query = ref('')
const expanded = ref<Set<string>>(new Set())
const picked = ref('')

/** 目录在前、文件在后，各自按名称排序 */
function sortNodes(nodes: FileNode[]): FileNode[] {
  return [...nodes]
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-Hans-CN')
    })
    .map((node) =>
      node.children ? { ...node, children: sortNodes(node.children) } : node,
    )
}

/** 按关键词过滤目录树，命中目录时保留其完整子树 */
function filterTree(nodes: FileNode[], keyword: string): FileNode[] {
  const result: FileNode[] = []
  for (const node of nodes) {
    if (node.type === 'directory') {
      if (node.name.toLowerCase().includes(keyword)) {
        result.push(node)
        continue
      }
      const children = node.children ? filterTree(node.children, keyword) : []
      if (children.length) result.push({ ...node, children })
      continue
    }
    if (
      node.name.toLowerCase().includes(keyword) ||
      node.path.toLowerCase().includes(keyword)
    ) {
      result.push(node)
    }
  }
  return result
}

const normalizedQuery = computed(() => query.value.trim().toLowerCase())

const rows = computed<Row[]>(() => {
  const keyword = normalizedQuery.value
  const source = keyword ? filterTree(tree.value, keyword) : tree.value
  const list: Row[] = []

  function walk(nodes: FileNode[], depth: number) {
    for (const node of nodes) {
      list.push({ node, depth })
      if (node.type !== 'directory' || !node.children) continue
      const open = Boolean(keyword) || expanded.value.has(node.path)
      if (open) walk(node.children, depth + 1)
    }
  }

  walk(source, 0)
  return list
})

const canConfirm = computed(() => Boolean(picked.value))

function toggle(node: FileNode) {
  const next = new Set(expanded.value)
  if (next.has(node.path)) next.delete(node.path)
  else next.add(node.path)
  expanded.value = next
}

function choose(node: FileNode) {
  if (node.type === 'directory') {
    toggle(node)
    return
  }
  picked.value = node.path
}

function confirm() {
  if (!picked.value) return
  emit('select', picked.value)
  emit('update:visible', false)
}

async function load() {
  if (!props.projectId) return
  loading.value = true
  error.value = ''
  try {
    tree.value = sortNodes(await fetchTree(props.projectId))
  } catch (err) {
    tree.value = []
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

function close() {
  emit('update:visible', false)
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    query.value = ''
    picked.value = props.selected
    void load()
  },
  { immediate: true },
)

function rowStyle(depth: number) {
  return { paddingLeft: `${8 + depth * 14}px` }
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="选择脚本文件"
    :icon="FolderOpen"
    :width="460"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="picker">
      <div class="picker__toolbar">
        <div class="picker__search">
          <Search :size="13" class="picker__search-icon" />
          <UiInput v-model="query" placeholder="按名称筛选" />
        </div>
        <UiButton variant="ghost" size="sm" :loading="loading" title="刷新" @click="load">
          <RefreshCw v-if="!loading" :size="13" />
        </UiButton>
      </div>

      <div class="picker__body">
        <div v-if="loading && !tree.length" class="picker__state">加载中…</div>
        <div v-else-if="error" class="picker__state is-error">
          {{ error }}
          <button type="button" class="picker__retry" @click="load">重试</button>
        </div>
        <div v-else-if="!rows.length" class="picker__state">
          {{ normalizedQuery ? '没有匹配的文件' : '项目里没有文件' }}
        </div>
        <ul v-else class="picker__list">
          <li v-for="row in rows" :key="row.node.path">
            <button
              type="button"
              class="picker__item"
              :class="{
                'is-dir': row.node.type === 'directory',
                'is-active': picked === row.node.path,
              }"
              :style="rowStyle(row.depth)"
              :title="row.node.path"
              @click="choose(row.node)"
              @dblclick="row.node.type === 'file' && confirm()"
            >
              <template v-if="row.node.type === 'directory'">
                <ChevronRight
                  class="picker__chevron"
                  :class="{
                    'is-open': normalizedQuery || expanded.has(row.node.path),
                  }"
                  :size="13"
                />
                <FolderOpen v-if="expanded.has(row.node.path)" :size="15" />
                <Folder v-else :size="15" />
              </template>
              <template v-else>
                <span class="picker__dot-slot" aria-hidden="true" />
                <FileTypeIcon :name="row.node.name" />
              </template>
              <span class="picker__name">{{ row.node.name }}</span>
            </button>
          </li>
        </ul>
      </div>

      <div class="picker__path" :title="picked">
        {{ picked || '未选择文件' }}
      </div>
    </div>

    <template #actions>
      <UiButton variant="ghost" @click="close">取消</UiButton>
      <UiButton variant="primary" :disabled="!canConfirm" @click="confirm">确定</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.picker {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.picker__toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.picker__search {
  position: relative;
  flex: 1;
  min-width: 0;
}

.picker__search-icon {
  position: absolute;
  top: 50%;
  left: 8px;
  color: var(--text-subtle);
  transform: translateY(-50%);
  pointer-events: none;
}

.picker__search :deep(.ui-input) {
  padding-left: 26px;
}

.picker__body {
  height: 300px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.picker__state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 100%;
  color: var(--text-muted);
  font-size: 13px;
}

.picker__state.is-error {
  color: var(--danger);
}

.picker__retry {
  border: none;
  background: transparent;
  color: var(--accent);
  font-size: 13px;
  cursor: pointer;
}

.picker__list {
  list-style: none;
  margin: 0;
  padding: 4px 0;
}

.picker__item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 4px 8px;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.picker__item:hover {
  background: var(--surface-hover);
}

.picker__item.is-active {
  background: var(--accent-soft);
  color: var(--accent);
}

.picker__chevron {
  flex-shrink: 0;
  color: var(--text-muted);
  transition: transform 150ms ease;
}

.picker__chevron.is-open {
  transform: rotate(90deg);
}

.picker__dot-slot {
  flex-shrink: 0;
  width: 13px;
}

.picker__name {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.picker__path {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>
