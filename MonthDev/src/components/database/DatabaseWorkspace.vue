<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Code2,
  Database,
  Info,
  Layers,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Table2,
  Trash2,
  Zap,
} from 'lucide-vue-next'
import ConnectionManager from './ConnectionManager.vue'
import TableStructure from './TableStructure.vue'
import TableDataGrid from './TableDataGrid.vue'
import SqlConsole from './SqlConsole.vue'
import SchemaGraph from './SchemaGraph.vue'
import DatabaseOverview from './DatabaseOverview.vue'
import {
  createConnection,
  deleteConnection,
  fetchConnections,
  fetchSchemaGraph,
  fetchTables,
  testConnection,
  updateConnection,
  type ConnectionInput,
  type DbConnection,
  type GraphData,
  type TableInfo,
} from '../../api/database'
import { getErrorMessage } from '../../api/client'
import { useToastStore } from '../../stores/toast'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'

type Tab = 'info' | 'structure' | 'data' | 'sql' | 'graph'

const toast = useToastStore()
const route = useRoute()
const router = useRouter()

/** 连接作用域：不传 projectId 时操作工作区的独立连接池，传了则只看该项目的连接 */
const props = withDefaults(defineProps<{ projectId?: string }>(), { projectId: '' })

const connections = ref<DbConnection[]>([])
const activeId = ref('')
const tables = ref<TableInfo[]>([])
const selected = ref<TableInfo | null>(null)
const tabs: { key: Tab; label: string; icon: typeof Table2 }[] = [
  { key: 'info', label: '概览', icon: Info },
  { key: 'structure', label: '结构', icon: Layers },
  { key: 'data', label: '数据', icon: Table2 },
  { key: 'sql', label: 'SQL', icon: Code2 },
  { key: 'graph', label: '关系图', icon: Network },
]

function readTabQuery(): Tab {
  const value = typeof route.query.dbTab === 'string' ? route.query.dbTab : ''
  return tabs.some((item) => item.key === value) ? (value as Tab) : 'info'
}

const tab = ref<Tab>(readTabQuery())
const filter = ref('')
const loadingTables = ref(false)
const managerOpen = ref(false)
const managerCreate = ref(false)
const saving = ref(false)
const graph = ref<GraphData | null>(null)
const graphLoading = ref(false)

const active = computed(() => connections.value.find((item) => item.id === activeId.value))

const filteredTables = computed(() => {
  const keyword = filter.value.trim().toLowerCase()
  if (!keyword) return tables.value
  return tables.value.filter((table) => table.name.toLowerCase().includes(keyword))
})

const driverLabel: Record<string, string> = {
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  sqlite: 'SQLite',
}

async function loadConnections() {
  try {
    connections.value = await fetchConnections(props.projectId)
    if (!connections.value.some((item) => item.id === activeId.value)) {
      activeId.value = connections.value[0]?.id ?? ''
    }
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

async function loadTables() {
  if (!activeId.value) {
    tables.value = []
    return
  }
  loadingTables.value = true
  try {
    tables.value = await fetchTables(props.projectId, activeId.value)
  } catch (err) {
    tables.value = []
    toast.error(getErrorMessage(err))
  } finally {
    loadingTables.value = false
  }
}

function selectTab(key: Tab) {
  if (tab.value === key) return
  tab.value = key
  const query = { ...route.query }
  if (key === 'info') delete query.dbTab
  else query.dbTab = key
  if (query.dbTab === route.query.dbTab) return
  router.push({ query })
}

function selectTable(table: TableInfo) {
  selected.value = table
  if (tab.value === 'graph' || tab.value === 'info') selectTab('structure')
}

function selectFromGraph(target: { schema: string; name: string }) {
  const found = tables.value.find(
    (table) => table.name === target.name && table.schema === target.schema,
  )
  selected.value = found ?? { schema: target.schema, name: target.name, type: 'table' }
  selectTab('structure')
}

async function loadGraph() {
  if (!activeId.value) return
  graphLoading.value = true
  try {
    graph.value = await fetchSchemaGraph(props.projectId, activeId.value)
  } catch (err) {
    graph.value = null
    toast.error(getErrorMessage(err))
  } finally {
    graphLoading.value = false
  }
}

function openCreate() {
  managerCreate.value = true
  managerOpen.value = true
}

function openEdit() {
  if (!active.value) {
    openCreate()
    return
  }
  managerCreate.value = false
  managerOpen.value = true
}

async function handleSave(payload: ConnectionInput & { id?: string }) {
  saving.value = true
  try {
    if (payload.id) {
      const { id, password, ...rest } = payload
      const body = password ? { ...rest, password } : rest
      const saved = await updateConnection(props.projectId, id, body)
      connections.value = connections.value.map((item) => (item.id === saved.id ? saved : item))
      toast.success('连接已更新')
      await loadTables()
    } else {
      const created = await createConnection(props.projectId, payload)
      connections.value = [created, ...connections.value]
      activeId.value = created.id
      toast.success('连接已创建')
    }
    managerOpen.value = false
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    saving.value = false
  }
}

const pendingDelete = ref<DbConnection | null>(null)
const confirmOpen = computed({
  get: () => pendingDelete.value !== null,
  set: (value: boolean) => {
    if (!value) pendingDelete.value = null
  },
})
const confirmMessage = computed(() =>
  pendingDelete.value ? `删除连接「${pendingDelete.value.name}」？` : '',
)

function handleDelete(id?: string) {
  const targetId = id || activeId.value
  const current = connections.value.find((item) => item.id === targetId)
  if (!current) return
  pendingDelete.value = current
}

async function runDelete() {
  const current = pendingDelete.value
  pendingDelete.value = null
  if (!current) return
  try {
    await deleteConnection(props.projectId, current.id)
    connections.value = connections.value.filter((item) => item.id !== current.id)
    activeId.value = connections.value[0]?.id ?? ''
    toast.success('连接已删除')
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

async function handleTest(id?: string) {
  const targetId = id || activeId.value
  if (!targetId) return
  try {
    const result = await testConnection(props.projectId, targetId)
    toast.success(`连接成功 · ${result.version} · ${result.elapsed_ms} ms`)
    await loadTables()
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

let connectionReady = false

watch(activeId, () => {
  selected.value = null
  graph.value = null
  if (connectionReady) {
    tab.value = 'info'
    if (typeof route.query.dbTab === 'string') {
      const query = { ...route.query }
      delete query.dbTab
      router.replace({ query })
    }
  }
  connectionReady = true
  loadTables()
  if (tab.value === 'graph') loadGraph()
})

watch(
  () => route.query.dbTab,
  () => {
    const next = readTabQuery()
    if (next !== tab.value) tab.value = next
  },
)

watch(tab, (value) => {
  if (value === 'graph' && !graph.value && !graphLoading.value) loadGraph()
})

function resetToOverview() {
  tab.value = 'info'
  if (typeof route.query.dbTab === 'string') {
    const query = { ...route.query }
    delete query.dbTab
    router.replace({ query })
  }
}

// 切作用域（比如从独立连接池切到某个项目）：清掉旧连接与选中状态重新拉
watch(
  () => props.projectId,
  () => {
    connections.value = []
    activeId.value = ''
    tables.value = []
    selected.value = null
    graph.value = null
    resetToOverview()
    void loadConnections()
  },
)

onMounted(() => {
  resetToOverview()
  loadConnections()
})
</script>

<template>
  <section class="db">
    <aside class="db__side">
      <div class="db__side-head">
        <button class="db__connect" type="button" @click="openEdit">
          <Plus :size="14" />
          建立连接
        </button>
      </div>

      <div v-if="active" class="db__conn">
        <span class="db__badge">{{ driverLabel[active.driver] ?? active.driver }}</span>
        <span class="db__target">{{ active.driver === 'sqlite' ? active.file_path : `${active.host}:${active.port}/${active.database}` }}</span>
        <div class="db__conn-actions">
          <button class="icon-btn" type="button" title="测试连接" @click="handleTest()">
            <Zap :size="13" />
          </button>
          <button class="icon-btn" type="button" title="编辑连接" @click="openEdit">
            <Pencil :size="13" />
          </button>
          <button class="icon-btn" type="button" title="删除连接" @click="handleDelete()">
            <Trash2 :size="13" />
          </button>
          <button class="icon-btn" type="button" title="刷新表" @click="loadTables">
            <RefreshCw :size="13" />
          </button>
        </div>
      </div>

      <div class="db__filter">
        <input v-model="filter" class="db__input" type="text" placeholder="筛选表" />
      </div>

      <div class="db__tables">
        <div v-if="!active" class="db__hint">还没有数据库连接</div>
        <div v-else-if="loadingTables" class="db__hint">加载中…</div>
        <div v-else-if="!filteredTables.length" class="db__hint">没有表</div>
        <template v-else>
          <button
            v-for="table in filteredTables"
            :key="`${table.schema}.${table.name}`"
            class="db__table"
            :class="{ 'is-active': selected?.name === table.name && selected?.schema === table.schema }"
            type="button"
            @click="selectTable(table)"
          >
            <Table2 :size="12" />
            <span class="db__table-name">{{ table.name }}</span>
            <span v-if="table.type === 'view'" class="db__table-tag">视图</span>
          </button>
        </template>
      </div>
    </aside>

    <div class="db__main">
      <header class="db__tabs">
        <button
          v-for="item in tabs"
          :key="item.key"
          class="db__tab"
          :class="{ 'is-active': tab === item.key }"
          type="button"
          @click="selectTab(item.key)"
        >
          <component :is="item.icon" :size="13" />
          {{ item.label }}
        </button>
        <span v-if="active" class="db__readonly" :class="{ 'is-writable': !active.read_only }">
          {{ active.read_only ? '只读' : '可写' }}
        </span>
      </header>

      <div v-if="!active" class="db__empty">
        <Database :size="22" />
        <p class="db__empty-text">添加一个数据库连接开始查看</p>
        <button class="db__empty-btn" type="button" @click="openCreate">新建连接</button>
      </div>

      <template v-else>
        <template v-if="tab === 'info'">
          <DatabaseOverview :project-id="projectId" :connection-id="active.id" />
        </template>

        <template v-else-if="tab === 'graph'">
          <div v-if="graphLoading" class="db__empty">加载中…</div>
          <SchemaGraph
            v-else-if="graph"
            :data="graph"
            :connection-id="active.id"
            @select="selectFromGraph"
          />
          <div v-else class="db__empty">暂无关系数据</div>
        </template>

        <template v-else-if="tab === 'sql'">
          <SqlConsole
            :project-id="projectId"
            :connection-id="active.id"
            :read-only="active.read_only"
          />
        </template>

        <template v-else>
          <TableStructure
            v-if="selected && tab === 'structure'"
            :project-id="projectId"
            :connection-id="active.id"
            :table="selected"
          />
          <TableDataGrid
            v-else-if="selected && tab === 'data'"
            :project-id="projectId"
            :connection-id="active.id"
            :table="selected"
          />
          <div v-else class="db__empty">从左侧选择一个表</div>
        </template>
      </template>
    </div>

    <ConnectionManager
      v-if="managerOpen"
      :connections="connections"
      :active-id="activeId"
      :start-in-create="managerCreate"
      :busy="saving"
      @close="managerOpen = false"
      @select="activeId = $event"
      @save="handleSave"
      @delete="handleDelete"
      @test="handleTest"
    />

    <UiConfirmDialog
      v-model:visible="confirmOpen"
      title="删除连接"
      confirm-text="删除"
      danger
      @confirm="runDelete"
    >
      {{ confirmMessage }}
    </UiConfirmDialog>
  </section>
</template>

<style scoped>
.db {
  display: flex;
  flex: 1;
  min-height: 0;
  background: var(--surface);
}

.db__side {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  width: 248px;
  min-height: 0;
  border-right: 1px solid var(--border);
  background: var(--surface-muted);
}

.db__side-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}

.db__connect {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.db__connect:hover {
  background: var(--surface-hover);
}

.db__conn {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}

.db__badge {
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--surface-hover);
  color: var(--text);
  font-size: 11px;
}

.db__target {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.db__conn-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.db__filter {
  flex-shrink: 0;
  padding: 8px 10px;
}

.db__input {
  box-sizing: border-box;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
}

.db__tables {
  flex: 1;
  min-height: 0;
  padding: 0 6px 8px;
  overflow-y: auto;
}

.db__table {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.db__table:hover {
  background: var(--surface-hover);
}

.db__table.is-active {
  background: var(--surface-muted);
  color: var(--text);
}

.db__table-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.db__table-tag {
  color: var(--text-subtle);
  font-size: 10.5px;
}

.db__hint {
  padding: 14px 8px;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.db__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.db__tabs {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  height: 34px;
  padding: 0 8px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.db__tab {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.db__tab:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.db__tab.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--border);
}

.db__readonly {
  margin-left: auto;
  padding: 1px 7px;
  border-radius: 3px;
  background: var(--accent-soft);
  color: var(--info);
  font-size: 11px;
}

.db__readonly.is-writable {
  background: var(--warning-soft);
  color: var(--warning);
}

.db__empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-muted);
  font-size: 13px;
}

.db__empty-text {
  margin: 0;
}

.db__empty-btn {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}

.db__empty-btn:hover {
  background: var(--surface-hover);
}

.icon-btn {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
