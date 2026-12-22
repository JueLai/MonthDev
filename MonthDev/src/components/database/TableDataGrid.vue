<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import UiPagination from '../ui/UiPagination.vue'
import { fetchRows, type CellValue, type TableInfo } from '../../api/database'
import { getErrorMessage } from '../../api/client'

const props = withDefaults(defineProps<{
  projectId?: string
  connectionId: string
  table: TableInfo
}>(), { projectId: '' })

const columns = ref<string[]>([])
const rows = ref<CellValue[][]>([])
const page = ref(1)
const pageSize = ref(100)
const total = ref(0)
const order = ref('')
const loading = ref(false)
const error = ref('')

const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

const rangeLabel = computed(() => {
  if (!total.value) return '共 0 条'
  const start = (page.value - 1) * pageSize.value + 1
  return `${start} – ${start + rows.value.length - 1} / 共 ${total.value} 条`
})

async function load() {
  if (!props.connectionId || !props.table) return
  loading.value = true
  error.value = ''
  try {
    const result = await fetchRows(props.projectId, props.connectionId, props.table.name, {
      schema: props.table.schema,
      limit: pageSize.value,
      offset: (page.value - 1) * pageSize.value,
      order: order.value || undefined,
    })
    columns.value = result.columns
    rows.value = result.rows
    total.value = result.total ?? 0
    if (page.value > pageCount.value) {
      page.value = pageCount.value
      return
    }
  } catch (err) {
    error.value = getErrorMessage(err)
    rows.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

function toggleOrder(column: string) {
  order.value = order.value === column ? '' : column
  if (page.value !== 1) page.value = 1
  else load()
}

function cellText(value: CellValue) {
  if (value === null) return 'NULL'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return String(value)
}

watch(
  () => [props.projectId, props.connectionId, props.table.name, props.table.schema],
  () => {
    order.value = ''
    if (page.value !== 1) page.value = 1
    else load()
  },
  { immediate: true },
)

watch([page, pageSize], () => load())
</script>

<template>
  <div class="data">
    <div class="data__bar">
      <span class="data__count">{{ rangeLabel }}</span>
      <div class="data__actions">
        <button class="icon-btn" type="button" title="刷新" :disabled="loading" @click="load()">
          <RefreshCw :size="13" />
        </button>
      </div>
    </div>

    <div v-if="error" class="data__hint">{{ error }}</div>
    <div v-else-if="loading" class="data__hint">加载中…</div>

    <div v-else class="data__scroll">
      <table class="grid">
        <thead>
          <tr>
            <th class="grid__idx">#</th>
            <th
              v-for="column in columns"
              :key="column"
              class="grid__head"
              :class="{ 'is-ordered': order === column }"
              @click="toggleOrder(column)"
            >
              {{ column }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!rows.length">
            <td class="grid__empty" :colspan="columns.length + 1">没有数据</td>
          </tr>
          <tr v-for="(row, rowIndex) in rows" :key="rowIndex">
            <td class="grid__idx">{{ (page - 1) * pageSize + rowIndex + 1 }}</td>
            <td
              v-for="(cell, cellIndex) in row"
              :key="cellIndex"
              :class="{ 'grid__null': cell === null }"
              :title="cellText(cell)"
            >
              {{ cellText(cell) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <footer class="data__foot">
      <UiPagination
        v-model="page"
        v-model:page-size="pageSize"
        :total="pageCount"
        :page-sizes="[20, 50, 100, 200]"
        :disabled="loading"
      />
    </footer>
  </div>
</template>

<style scoped>
.data {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.data__bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 32px;
  padding: 0 10px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.data__count {
  color: var(--text-muted);
  font-size: 12px;
}

.data__actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.icon-btn {
  display: flex;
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

.icon-btn:hover:not(:disabled) {
  background: var(--border);
  color: var(--text);
}

.icon-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.data__hint {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 13px;
}

.data__scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.grid {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 12.5px;
}

.data__foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: flex-end;
  height: 40px;
  padding: 0 10px;
  border-top: 1px solid var(--border);
  background: var(--surface-muted);
}

.grid th,
.grid td {
  max-width: 320px;
  padding: 5px 10px;
  overflow: hidden;
  border-right: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grid th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg);
  color: var(--text);
  font-weight: 500;
  cursor: pointer;
  user-select: none;
}

.grid th:hover,
.grid th.is-ordered {
  color: var(--accent);
}

.grid tbody tr:hover {
  background: var(--surface-muted);
}

.grid__idx {
  width: 44px;
  color: var(--text-disabled);
  text-align: right;
}

.grid__null {
  color: var(--text-disabled);
  font-style: italic;
}

.grid__empty {
  padding: 28px 10px;
  color: var(--text-subtle);
  font-size: 13px;
  text-align: center;
}
</style>
