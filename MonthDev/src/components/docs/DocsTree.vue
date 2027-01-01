<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight, Folder, FolderOpen } from 'lucide-vue-next'
import { useEditorStore } from '../../stores/editor'
import { categoryLabel, DOC_ROOT, LEGACY_DOC_ROOT } from '../../utils/docs'
import { isTightDoubleClick } from '../../utils/doubleClick'
import { useToastStore } from '../../stores/toast'
import FileTypeIcon from '../editor/FileTypeIcon.vue'
import TreeInlineInput from '../editor/TreeInlineInput.vue'
import type { FileNode } from '../../types/editor'

const props = withDefaults(
  defineProps<{
    nodes: FileNode[]
    depth?: number
    parentPath?: string
    activeImage?: string | null
    /** 父级仓库节点：为 repo 时把子项按「根目录 / 文档目录」分组显示 */
    repo?: FileNode | null
  }>(),
  {
    depth: 0,
    parentPath: '',
    activeImage: null,
    repo: null,
  },
)

const emit = defineEmits<{
  (e: 'open-image', path: string): void
  (e: 'open-doc', path: string): void
  (e: 'init-repo', repo: string): void
}>()

const store = useEditorStore()
const toast = useToastStore()

/** 目录行点击：严格双击（≤ 300ms 同点）才进重命名，否则展开 / 收起 */
function handleDirectoryClick(event: MouseEvent, node: FileNode) {
  if (isTightDoubleClick(event, node.path)) {
    store.openRenameDialog(node.path, 'docs')
    return
  }
  store.toggleDocsExpanded(node.path)
}

/** 文件 / 图片行点击：严格双击进重命名，否则打开 */
function handleNodeClick(event: MouseEvent, node: FileNode) {
  if (isTightDoubleClick(event, node.path)) {
    store.openRenameDialog(node.path, 'docs')
    return
  }
  if (node.kind === 'image') emit('open-image', node.path)
  else emit('open-doc', node.path)
}

/** 迁移旧 docs/ 目录：先确认再调接口，成功后树会自动刷新 */
async function migrate(repo: string) {
  const ok = window.confirm(
    `把旧的 ${LEGACY_DOC_ROOT}/ 目录重命名为 ${DOC_ROOT}/？\n${DOC_ROOT}/ 目前不存在，迁移后目录内容不变。`,
  )
  if (!ok) return
  const done = await store.migrateDocsRepo(repo)
  if (done) toast.success('文档目录已迁移')
}

const entry = computed(() => store.entryDialog)
const createState = computed(() => {
  const state = entry.value
  if (!state || state.kind !== 'docs' || state.mode === 'rename') return null
  return (state.parent ?? '') === props.parentPath ? state : null
})

function renameState(node: FileNode) {
  const state = entry.value
  if (!state || state.kind !== 'docs' || state.mode !== 'rename') return null
  return state.path === node.path ? state : null
}

function displayName(node: FileNode, depth: number) {
  return depth === 1 ? categoryLabel(node.name) : node.name
}

interface TreeGroup {
  key: string
  nodes: FileNode[]
}

/** 节点是否位于文档根目录下（空串表示整个仓库就是文档目录） */
function inDocsRoot(path: string, docsRoot: string) {
  if (!docsRoot) return true
  return path === docsRoot || path.startsWith(`${docsRoot}/`)
}

/**
 * 仓库节点的子项分组：仓库根的文件（README 等）排在前面，文档根目录下的内容跟在后面。
 * 不再显示「根目录 / 文档目录」分组标题，只保留先后顺序。
 */
const groups = computed<TreeGroup[]>(() => {
  const repo = props.repo
  const all: TreeGroup[] = [{ key: 'all', nodes: props.nodes }]
  if (!repo || repo.kind !== 'repo') return all

  const docsRoot = repo.docsRoot ?? ''
  const rootNodes = props.nodes.filter((node) => !inDocsRoot(node.path, docsRoot))
  const docNodes = props.nodes.filter((node) => inDocsRoot(node.path, docsRoot))
  // 只有一类时不必分组（例如文档库、仓库根没有 README）
  if (!rootNodes.length || !docNodes.length) return all

  return [
    { key: 'root', nodes: rootNodes },
    { key: 'docs', nodes: docNodes },
  ]
})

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
</script>

<template>
  <ul class="docs-tree">
    <li v-if="createState" class="docs-tree__inline">
      <TreeInlineInput
        :key="`${createState.mode}:${createState.parent ?? ''}`"
        :depth="depth"
        :mode="createState.mode"
        :initial-name="createState.name"
        :busy="store.entryBusy"
        @submit="store.submitEntryDialog"
        @cancel="store.closeEntryDialog"
      />
    </li>

    <template v-for="group in groups" :key="group.key">
      <li v-for="node in group.nodes" :key="node.path">
        <div v-if="node.kind === 'repo'" class="docs-tree__repo" :style="rowStyle(depth)">
          <!-- 仓库根节点永远展开，不可收起 -->
          <button
            type="button"
            class="docs-tree__item docs-tree__item--repo docs-tree__item--static"
            @contextmenu.stop.prevent="store.openTreeMenu($event, node.path)"
          >
            <FolderOpen class="docs-tree__folder" :size="15" />
            <span class="docs-tree__name">{{ node.name }}</span>
            <span v-if="node.library" class="docs-tree__badge">项目</span>
          </button>
          <button
            v-if="node.missing?.length"
            type="button"
            class="docs-tree__init"
            @click="$emit('init-repo', node.repoPath ?? '')"
          >
            初始化
          </button>
        </div>

        <TreeInlineInput
          v-else-if="renameState(node)"
          :key="`rename:${node.path}`"
          :depth="depth"
          mode="rename"
          :initial-name="renameState(node)?.name ?? ''"
          :busy="store.entryBusy"
          @submit="store.submitEntryDialog"
          @cancel="store.closeEntryDialog"
        />

        <button
          v-else-if="node.type === 'directory'"
          type="button"
          class="docs-tree__item"
          :style="rowStyle(depth)"
          @click="handleDirectoryClick($event, node)"
          @contextmenu.stop.prevent="store.openTreeMenu($event, node.path)"
        >
          <ChevronRight
            class="docs-tree__chevron"
            :class="{ 'is-open': store.docsExpandedPaths.has(node.path) }"
            :size="13"
          />
          <FolderOpen
            v-if="store.docsExpandedPaths.has(node.path)"
            class="docs-tree__folder"
            :size="15"
          />
          <Folder v-else class="docs-tree__folder" :size="15" />
          <span class="docs-tree__name">{{ displayName(node, depth) }}</span>
          <span v-if="depth === 1 && node.count !== undefined" class="docs-tree__count">
            {{ node.count }}
          </span>
        </button>

        <button
          v-else
          type="button"
          class="docs-tree__item"
          :class="{
            'is-active':
              node.kind === 'image'
                ? activeImage === node.path
                : store.docsActivePath === node.path,
          }"
          :style="rowStyle(depth)"
          @click="handleNodeClick($event, node)"
          @contextmenu.stop.prevent="store.openTreeMenu($event, node.path)"
        >
          <span class="docs-tree__chevron-slot" aria-hidden="true" />
          <FileTypeIcon :name="node.name" />
          <span class="docs-tree__name">{{ node.name }}</span>
        </button>

        <!-- 旧 docs/ 目录：不自动改用户文件，只在仓库节点下给一个迁移入口 -->
        <div
          v-if="node.kind === 'repo' && node.legacyMovable"
          class="docs-tree__legacy"
          :style="rowStyle(depth + 1)"
        >
          <span class="docs-tree__legacy-text" :title="node.legacyRoot">
            旧 {{ LEGACY_DOC_ROOT }}/ 目录可以迁移成 {{ DOC_ROOT }}/
          </span>
          <button
            type="button"
            class="docs-tree__init"
            :disabled="store.docsMigrating"
            @click="migrate(node.repoPath ?? '')"
          >
            {{ store.docsMigrating ? '迁移中…' : '迁移' }}
          </button>
        </div>

        <DocsTree
          v-if="
            node.type === 'directory' &&
            (node.kind === 'repo' || store.docsExpandedPaths.has(node.path)) &&
            node.children
          "
          :nodes="node.children"
          :depth="depth + 1"
          :parent-path="node.path"
          :active-image="activeImage"
          :repo="node.kind === 'repo' ? node : null"
          @open-image="$emit('open-image', $event)"
          @open-doc="$emit('open-doc', $event)"
          @init-repo="$emit('init-repo', $event)"
        />
      </li>
    </template>
  </ul>
</template>

<style scoped>
.docs-tree {
  list-style: none;
  margin: 0;
  padding: 0;
}

.docs-tree__repo {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-right: 8px;
}

/* 旧 docs/ 迁移提示行：文字 + 迁移按钮 */
.docs-tree__legacy {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-right: 8px;
  padding-top: 2px;
  padding-bottom: 2px;
}

.docs-tree__legacy-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.docs-tree__repo .docs-tree__item {
  flex: 1;
  min-width: 0;
}

.docs-tree__item {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 4px 8px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.6;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.docs-tree__item--repo {
  font-weight: 500;
}

/* 仓库根节点固定展开：没有折叠交互，也就不要 hover 反馈 */
.docs-tree__item--static {
  cursor: default;
}

.docs-tree__item--static:hover {
  background: transparent;
}

.docs-tree__item .docs-tree__chevron {
  flex-shrink: 0;
  color: var(--text-muted);
}

.docs-tree__item .docs-tree__folder {
  flex-shrink: 0;
  color: var(--text-muted);
}

.docs-tree__item:hover {
  background: var(--surface-hover);
}

.docs-tree__item.is-active {
  background: var(--surface-active);
  font-weight: 500;
}

.docs-tree__item.is-active:hover {
  background: var(--border-strong);
}

.docs-tree__item:focus-visible,
.docs-tree__init:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.docs-tree__chevron {
  flex-shrink: 0;
  transition: transform 150ms ease;
}

.docs-tree__chevron.is-open {
  transform: rotate(90deg);
}

.docs-tree__chevron-slot {
  flex-shrink: 0;
  width: 13px;
}

.docs-tree__name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.docs-tree__count {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 400;
  color: var(--text-muted);
}

.docs-tree__badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
}

.docs-tree__init {
  flex-shrink: 0;
  height: 20px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.docs-tree__init:hover {
  background: var(--surface-hover);
}

@media (prefers-reduced-motion: reduce) {
  .docs-tree__item,
  .docs-tree__chevron,
  .docs-tree__init {
    transition: none;
  }
}
</style>
