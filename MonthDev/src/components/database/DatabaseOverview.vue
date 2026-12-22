<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import { fetchDatabaseInfo, type DatabaseInfo } from '../../api/database'
import { getErrorMessage } from '../../api/client'
import { formatBytes, formatCount } from '../../utils/number'
import { useToastStore } from '../../stores/toast'

const props = withDefaults(defineProps<{
  projectId?: string
  connectionId: string
}>(), { projectId: '' })

const toast = useToastStore()
const info = ref<DatabaseInfo | null>(null)
const loading = ref(false)

function formatDateTime(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const facts = computed(() => {
  const value = info.value
  if (!value) return []

  const items: { label: string; value: string; wide?: boolean }[] = [
    { label: '数据库', value: value.database || '—' },
    { label: '版本', value: value.version, wide: true },
  ]
  if (value.encoding) items.push({ label: '字符集', value: value.encoding })
  items.push({
    label: '地址',
    value:
      value.driver === 'sqlite'
        ? value.file_path
        : `${value.host}:${value.port}`,
    wide: value.driver === 'sqlite',
  })
  if (value.username) items.push({ label: '用户名', value: value.username })
  items.push({ label: '权限', value: value.read_only ? '只读' : '可写' })
  items.push({ label: '创建时间', value: formatDateTime(value.created_at) })
  items.push({ label: '最近修改', value: formatDateTime(value.updated_at) })
  return items
})

const stats = computed(() => {
  const value = info.value
  if (!value) return []

  const items: { label: string; value: string }[] = [
    { label: '表', value: formatCount(value.table_count) },
    { label: '视图', value: formatCount(value.view_count) },
    { label: '索引', value: formatCount(value.index_count) },
  ]
  if (value.schema_count !== null) {
    items.push({ label: 'Schema', value: formatCount(value.schema_count) })
  }
  if (value.row_count !== null) {
    items.push({ label: '估算行数', value: `≈ ${formatCount(value.row_count)}` })
  }
  if (value.data_bytes !== null) {
    items.push({ label: '数据大小', value: formatBytes(value.data_bytes) })
  }
  if (value.index_bytes !== null) {
    items.push({ label: '索引大小', value: formatBytes(value.index_bytes) })
  }
  items.push({ label: '总大小', value: formatBytes(value.total_bytes) })
  return items
})

async function load() {
  if (!props.connectionId) return
  loading.value = true
  try {
    info.value = await fetchDatabaseInfo(props.projectId, props.connectionId)
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    loading.value = false
  }
}

watch(() => props.connectionId, load)
onMounted(load)
</script>

<template>
  <div class="overview">
    <div v-if="!info" class="overview__hint">{{ loading ? '加载中…' : '暂无信息' }}</div>
    <template v-else>
      <section class="panel">
        <div class="panel__head">
          <h3 class="panel__title">基本信息</h3>
          <button class="panel__refresh" type="button" title="刷新" :disabled="loading" @click="load">
            <RefreshCw :size="12" :class="{ 'is-spinning': loading }" />
          </button>
        </div>
        <dl class="facts">
          <div v-for="item in facts" :key="item.label" class="fact" :class="{ 'fact--wide': item.wide }">
            <dt>{{ item.label }}</dt>
            <dd>{{ item.value }}</dd>
          </div>
        </dl>
      </section>

      <section class="panel">
        <div class="panel__head">
          <h3 class="panel__title">规模统计</h3>
        </div>
        <div class="stats">
          <div v-for="item in stats" :key="item.label" class="stat">
            <span class="stat__value">{{ item.value }}</span>
            <span class="stat__label">{{ item.label }}</span>
          </div>
        </div>
      </section>

      <section v-if="info.largest_tables.length" class="panel">
        <div class="panel__head">
          <h3 class="panel__title">最大的表</h3>
        </div>
        <div class="rows">
          <div v-for="table in info.largest_tables" :key="table.name" class="row">
            <span class="row__name">{{ table.name }}</span>
            <span class="row__meta">≈ {{ formatCount(table.rows) }} 行</span>
            <span class="row__value">{{ formatBytes(table.size_bytes) }}</span>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.overview {
  flex: 1;
  min-height: 0;
  padding: 16px 20px 24px;
  overflow-y: auto;
}

.overview__hint {
  padding: 40px 0;
  color: var(--text-muted);
  font-size: 13px;
  text-align: center;
}

.panel {
  margin-bottom: 22px;
}

.panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 24px;
  margin-bottom: 8px;
}

.panel__title {
  margin: 0;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.panel__refresh {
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
}

.panel__refresh:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.panel__refresh:disabled {
  cursor: default;
  opacity: 0.6;
}

.is-spinning {
  animation: spin 800ms linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.facts {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 0 24px;
  margin: 0;
}

.fact {
  display: flex;
  min-width: 0;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
}

.fact--wide {
  grid-column: 1 / -1;
}

.fact dt {
  flex-shrink: 0;
  width: 60px;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 18px;
}

.fact dd {
  margin: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 12.5px;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fact--wide dd {
  white-space: normal;
  word-break: break-all;
}

.stats {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
  gap: 8px;
}

.stat {
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-muted);
}

.stat__value {
  display: block;
  overflow: hidden;
  color: var(--text);
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.stat__label {
  display: block;
  margin-top: 2px;
  color: var(--text-subtle);
  font-size: 11.5px;
}

.rows {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.row {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 30px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  font-size: 12.5px;
}

.row:last-child {
  border-bottom: none;
}

.row__name {
  flex: 1;
  overflow: hidden;
  color: var(--text);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__meta {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11.5px;
}

.row__value {
  flex-shrink: 0;
  width: 76px;
  color: var(--text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
</style>
