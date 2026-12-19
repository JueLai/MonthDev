<script setup lang="ts">
import { computed } from 'vue'
import {
  Handle,
  MarkerType,
  Position,
  VueFlow,
  type Edge,
  type Node,
} from '@vue-flow/core'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import type { GraphData, GraphNode } from '../../api/workbench'
import { readToken, themeMode } from '../../utils/theme'

const props = defineProps<{
  data: GraphData
  connectionId: string
}>()

const emit = defineEmits<{
  (e: 'select', table: { schema: string; name: string }): void
}>()

const NODE_WIDTH = 268
const COLUMN_GAP = 120
const ROW_GAP = 72
const PER_ROW = 3
const HEADER_HEIGHT = 32
const COLUMN_HEIGHT = 20
const INDEX_HEIGHT = 16

function nodeHeight(node: GraphNode) {
  const columns = node.columns.length * COLUMN_HEIGHT + (node.columns.length ? 8 : 0)
  const indexes = node.indexes.length * INDEX_HEIGHT + (node.indexes.length ? 10 : 0)
  return HEADER_HEIGHT + columns + indexes
}

function layoutKey() {
  return `monthdev:graph-layout:${props.connectionId}`
}

function readLayout(): Record<string, { x: number; y: number }> {
  try {
    const raw = localStorage.getItem(layoutKey())
    return raw ? (JSON.parse(raw) as Record<string, { x: number; y: number }>) : {}
  } catch {
    return {}
  }
}

function handleDragStop(payload: {
  node: { id: string; position: { x: number; y: number } }
}) {
  const node = payload?.node
  if (!node?.id) return
  try {
    const saved = readLayout()
    saved[node.id] = { x: node.position.x, y: node.position.y }
    localStorage.setItem(layoutKey(), JSON.stringify(saved))
  } catch {
    // 本地存储不可用时忽略，不影响拖动
  }
}

const nodes = computed<Node[]>(() => {
  const saved = readLayout()
  const rowHeight: number[] = []
  const rowTop: number[] = []
  props.data.nodes.forEach((node, index) => {
    const row = Math.floor(index / PER_ROW)
    rowHeight[row] = Math.max(rowHeight[row] ?? 0, nodeHeight(node))
  })
  rowHeight.forEach((_, row) => {
    rowTop[row] = row === 0 ? 0 : rowTop[row - 1] + rowHeight[row - 1] + ROW_GAP
  })

  return props.data.nodes.map((node, index) => ({
    id: node.id,
    type: 'table',
    position: saved[node.id] ?? {
      x: (index % PER_ROW) * (NODE_WIDTH + COLUMN_GAP),
      y: rowTop[Math.floor(index / PER_ROW)] ?? 0,
    },
    data: node,
    style: {
      width: `${NODE_WIDTH}px`,
      padding: '0',
      border: 'none',
      background: 'transparent',
    },
  }))
})

const sourceHandle = (column: string) => `s-${column}`
const targetHandle = (column: string) => `t-${column}`

const graphColors = computed(() => {
  themeMode.value
  return {
    stroke: readToken('--border-strong', '#cbd2da'),
    label: readToken('--text-muted', '#4a5160'),
    labelBg: readToken('--surface', '#ffffff'),
  }
})

const edges = computed<Edge[]>(() =>
  props.data.edges.flatMap((edge) => {
    const base = {
      type: 'smoothstep',
      markerEnd: MarkerType.ArrowClosed,
      style: { stroke: graphColors.value.stroke, strokeWidth: 1.2 },
      labelStyle: {
        fill: graphColors.value.label,
        fontSize: '10.5px',
        fontFamily:
          "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      },
      labelBgStyle: { fill: graphColors.value.labelBg },
      labelBgPadding: [6, 2] as [number, number],
      labelBgBorderRadius: 3,
    }

    if (!edge.columns.length) {
      return [{ ...base, id: edge.id, source: edge.source, target: edge.target, label: edge.label }]
    }

    return edge.columns.map((pair, index) => ({
      ...base,
      id: edge.columns.length > 1 ? `${edge.id}#${index}` : edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: sourceHandle(pair.from),
      targetHandle: targetHandle(pair.to),
      label: edge.label,
    }))
  }),
)
</script>

<template>
  <div class="graph">
    <div v-if="!data.nodes.length" class="graph__hint">没有可展示的表</div>
    <VueFlow
      v-else
      :nodes="nodes"
      :edges="edges"
      :min-zoom="0.2"
      :max-zoom="1.6"
      :nodes-connectable="false"
      :edges-updatable="false"
      fit-view-on-init
      @node-drag-stop="handleDragStop"
    >
      <template #node-table="{ data }">
        <div
          class="node"
          :class="{ 'node--view': data.kind === 'view' }"
          @click="emit('select', { schema: data.schema, name: data.label })"
        >
          <div class="node__head">
            <span class="node__name">{{ data.label }}</span>
            <span class="node__count">{{ data.column_count }} 列</span>
          </div>
          <div class="node__cols">
            <div v-for="column in data.columns" :key="column.name" class="node__col">
              <Handle
                :id="targetHandle(column.name)"
                type="target"
                :position="Position.Left"
                class="node__handle"
              />
              <span class="node__col-name" :class="{ 'is-pk': column.primary }">
                {{ column.name }}
              </span>
              <span v-if="column.primary" class="node__pk">PK</span>
              <span class="node__col-type" :title="column.type">{{ column.type }}</span>
              <Handle
                :id="sourceHandle(column.name)"
                type="source"
                :position="Position.Right"
                class="node__handle"
              />
            </div>
          </div>
          <div v-if="data.indexes.length" class="node__indexes">
            <div v-for="idx in data.indexes" :key="idx.name" class="node__index">
              <span class="node__index-name" :class="{ 'is-unique': idx.unique }">
                {{ idx.name }}
              </span>
              <span class="node__index-cols">{{ idx.columns.join(', ') }}</span>
            </div>
          </div>
        </div>
      </template>
    </VueFlow>
  </div>
</template>

<style scoped>
.graph {
  position: relative;
  flex: 1;
  min-height: 0;
  background-color: var(--surface);
  background-image: radial-gradient(var(--border) 1px, transparent 1px);
  background-size: 16px 16px;
}

.graph__hint {
  display: flex;
  height: 100%;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 13px;
}

.node {
  overflow: visible;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  box-shadow: 0 2px 8px -2px rgba(15, 15, 15, 0.1);
  cursor: pointer;
  font-size: 12.5px;
  transition: border-color 150ms ease;
}

.node:hover {
  border-color: var(--border-strong);
}

.node--view {
  border-style: dashed;
}

.node__head {
  display: flex;
  box-sizing: border-box;
  height: 32px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
  border-radius: 6px 6px 0 0;
  background: var(--bg);
}

.node:hover .node__head {
  background: var(--surface-muted);
}

.node__name {
  overflow: hidden;
  color: var(--text);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node__count {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
}

.node__cols {
  padding: 4px 0;
}

.node__col {
  position: relative;
  display: flex;
  box-sizing: border-box;
  height: 20px;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
}

.node__col:hover {
  background: var(--surface-muted);
}

.node__pk {
  flex-shrink: 0;
  padding: 0 3px;
  border-radius: 2px;
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 9px;
  font-weight: 700;
  line-height: 14px;
  letter-spacing: 0.02em;
}

.node__col-name {
  overflow: hidden;
  color: var(--text);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node__col-name.is-pk {
  color: var(--text);
  font-weight: 600;
}

.node__col-type {
  flex-shrink: 0;
  overflow: hidden;
  max-width: 44%;
  margin-left: auto;
  color: var(--text-subtle);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node__handle {
  width: 7px;
  height: 7px;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--surface);
  border-radius: 50%;
  background: var(--border-strong);
}

.node__indexes {
  padding: 4px 10px 6px;
  border-top: 1px dashed var(--border);
}

.node__index {
  display: flex;
  gap: 6px;
  align-items: baseline;
  height: 16px;
  color: var(--text-muted);
}

.node__index-name {
  flex-shrink: 0;
  max-width: 110px;
  overflow: hidden;
  color: var(--warning);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node__index-name.is-unique {
  color: var(--info);
}

.node__index-cols {
  overflow: hidden;
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
