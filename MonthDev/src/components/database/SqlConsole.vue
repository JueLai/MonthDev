<script setup lang="ts">
import { computed, ref } from 'vue'
import { Play } from 'lucide-vue-next'
import MonacoEditor from '../editor/MonacoEditor.vue'
import { runQuery, type CellValue, type QueryResult } from '../../api/database'
import { getErrorMessage } from '../../api/client'

const props = withDefaults(defineProps<{
  projectId?: string
  connectionId: string
  readOnly: boolean
}>(), { projectId: '' })

const sql = ref('select 1')
const result = ref<QueryResult | null>(null)
const running = ref(false)
const error = ref('')

const meta = computed(() => {
  const data = result.value
  if (!data) return ''
  if (data.affected !== null) return `影响 ${data.affected} 行 · ${data.elapsed_ms} ms`
  return `${data.row_count}${data.has_more ? '+' : ''} 行 · ${data.elapsed_ms} ms`
})

async function run() {
  if (!props.connectionId || running.value) return
  running.value = true
  error.value = ''
  try {
    result.value = await runQuery(props.projectId, props.connectionId, sql.value, 200)
  } catch (err) {
    error.value = getErrorMessage(err)
    result.value = null
  } finally {
    running.value = false
  }
}

function cellText(value: CellValue) {
  if (value === null) return 'NULL'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return String(value)
}
</script>

<template>
  <div class="console">
    <div class="console__toolbar">
      <button class="run-btn" type="button" :disabled="running" @click="run">
        <Play :size="12" />
        {{ running ? '执行中…' : '执行' }}
      </button>
      <span v-if="meta" class="console__meta">{{ meta }}</span>
      <span v-if="readOnly" class="console__badge">只读</span>
    </div>

    <div class="console__editor">
      <MonacoEditor
        :path="`__workbench__/sql-${connectionId}.sql`"
        language="sql"
        :model-value="sql"
        @update:model-value="sql = $event"
        @save="run"
      />
    </div>

    <div v-if="error" class="console__hint console__hint--error">{{ error }}</div>
    <div v-else-if="!result" class="console__hint">执行 SQL 后在这里查看结果</div>
    <div v-else-if="!result.columns.length" class="console__hint">{{ meta }}</div>
    <div v-else class="console__scroll">
      <table class="grid">
        <thead>
          <tr>
            <th class="grid__idx">#</th>
            <th v-for="column in result.columns" :key="column">{{ column }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, rowIndex) in result.rows" :key="rowIndex">
            <td class="grid__idx">{{ rowIndex + 1 }}</td>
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
  </div>
</template>

<style scoped>
.console {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.console__toolbar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  height: 34px;
  padding: 0 10px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.run-btn {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--solid-bg);
  border-radius: 4px;
  background: var(--solid-bg);
  color: var(--solid-text);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.run-btn:hover:not(:disabled) {
  background: var(--inverse-bg);
}

.run-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.console__meta {
  color: var(--text-muted);
  font-size: 12px;
}

.console__badge {
  margin-left: auto;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--accent-soft);
  color: var(--info);
  font-size: 11px;
}

.console__editor {
  flex-shrink: 0;
  height: 42%;
  min-height: 140px;
  border-bottom: 1px solid var(--border);
}

.console__hint {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 13px;
}

.console__hint--error {
  color: var(--danger);
}

.console__scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.grid {
  border-collapse: separate;
  border-spacing: 0;
  font-size: 12.5px;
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
  background: var(--bg);
  color: var(--text);
  font-weight: 500;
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
</style>
