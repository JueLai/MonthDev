<script setup lang="ts">
import { ref, watch } from 'vue'
import { Copy } from 'lucide-vue-next'
import {
  fetchColumns,
  fetchIndexes,
  fetchTableDdl,
  type ColumnInfo,
  type IndexInfo,
  type TableInfo,
} from '../../api/database'
import { getErrorMessage } from '../../api/client'
import { useToastStore } from '../../stores/toast'

const props = withDefaults(defineProps<{
  projectId?: string
  connectionId: string
  table: TableInfo
}>(), { projectId: '' })

const toast = useToastStore()

const columns = ref<ColumnInfo[]>([])
const indexes = ref<IndexInfo[]>([])
const ddl = ref('')
const loading = ref(false)
const error = ref('')

async function load() {
  if (!props.connectionId || !props.table) return
  loading.value = true
  error.value = ''
  try {
    const [cols, idxs, statement] = await Promise.all([
      fetchColumns(props.projectId, props.connectionId, props.table.name, props.table.schema),
      fetchIndexes(props.projectId, props.connectionId, props.table.name, props.table.schema),
      fetchTableDdl(
        props.projectId,
        props.connectionId,
        props.table.name,
        props.table.schema,
      ).catch(() => null),
    ])
    columns.value = cols
    indexes.value = idxs
    ddl.value = statement?.ddl ?? ''
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

async function copyDdl() {
  if (!ddl.value) return
  try {
    await navigator.clipboard.writeText(ddl.value)
    toast.success('建表语句已复制')
  } catch {
    toast.error('复制失败，请手动选择复制')
  }
}

watch(
  () => [props.projectId, props.connectionId, props.table.name, props.table.schema],
  load,
  { immediate: true },
)
</script>

<template>
  <div class="structure">
    <div v-if="loading" class="structure__hint">加载中…</div>
    <div v-else-if="error" class="structure__hint">{{ error }}</div>

    <div v-else class="structure__inner">
      <section class="structure__block">
        <h4 class="structure__title">字段（{{ columns.length }}）</h4>
        <table class="grid">
          <thead>
            <tr>
              <th class="grid__idx">#</th>
              <th>列名</th>
              <th>类型</th>
              <th>可空</th>
              <th>默认值</th>
              <th>主键</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(column, index) in columns" :key="column.name">
              <td class="grid__idx">{{ index + 1 }}</td>
              <td class="grid__mono">{{ column.name }}</td>
              <td class="grid__mono">{{ column.type }}</td>
              <td>{{ column.nullable ? '是' : '否' }}</td>
              <td class="grid__muted">{{ column.default ?? '' }}</td>
              <td>{{ column.primary ? '是' : '' }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="structure__block">
        <h4 class="structure__title">索引（{{ indexes.length }}）</h4>
        <table v-if="indexes.length" class="grid">
          <thead>
            <tr>
              <th>索引名</th>
              <th>唯一</th>
              <th>字段</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in indexes" :key="item.name">
              <td class="grid__mono">{{ item.name }}</td>
              <td>{{ item.unique ? '是' : '' }}</td>
              <td class="grid__mono">{{ item.columns.join(', ') }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="structure__empty">没有索引</p>
      </section>

      <section v-if="ddl" class="structure__block">
        <div class="structure__head">
          <h4 class="structure__title">建表语句</h4>
          <button class="structure__copy" type="button" title="复制" @click="copyDdl">
            <Copy :size="12" />
          </button>
        </div>
        <pre class="structure__ddl">{{ ddl }}</pre>
      </section>
    </div>
  </div>
</template>

<style scoped>
.structure {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.structure__inner {
  padding: 14px 16px 24px;
}

.structure__hint {
  padding: 24px;
  color: var(--text-muted);
  font-size: 13px;
  text-align: center;
}

.structure__block + .structure__block {
  margin-top: 22px;
}

.structure__title {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}

.structure__empty {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
}

.structure__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.structure__head .structure__title {
  margin: 0;
}

.structure__copy {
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

.structure__copy:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.structure__ddl {
  max-height: 260px;
  margin: 0;
  padding: 10px 12px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface-muted);
  color: var(--text);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
}

.grid {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 12.5px;
}

.grid th,
.grid td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  white-space: nowrap;
}

.grid th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
  color: var(--text-muted);
  font-weight: 500;
}

.grid__idx {
  width: 36px;
  color: var(--text-subtle);
  text-align: right;
}

.grid__mono {
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.grid__muted {
  max-width: 260px;
  overflow: hidden;
  color: var(--text-muted);
  text-overflow: ellipsis;
}
</style>
