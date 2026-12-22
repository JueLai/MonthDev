<script setup lang="ts">
import { ref, watch } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import type { ApiCollection } from '../../api/apiTests'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'

interface VariablesSavePayload {
  variables: Record<string, string>
  secrets: string[]
  secretValues: Record<string, string>
  verify_tls: boolean
}

const props = defineProps<{
  visible: boolean
  collection: ApiCollection | null
  secretNames: string[]
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'save', payload: VariablesSavePayload): void
}>()

interface Row {
  name: string
  value: string
  secret: boolean
  saved: boolean
}

const rows = ref<Row[]>([])
const verifyTls = ref(true)
const originalSecrets = ref<string[]>([])

function rebuild() {
  const collection = props.collection
  if (!collection) {
    rows.value = []
    return
  }
  const secretNames = props.secretNames ?? []
  const entries = Object.entries(collection.variables ?? {})
  const used = new Set(entries.map(([name]) => name))

  const next: Row[] = entries.map(([name, value]) => {
    const secret = secretNames.includes(name)
    return { name, value: secret ? '' : value, secret, saved: secret }
  })

  for (const name of secretNames) {
    if (!used.has(name)) next.push({ name, value: '', secret: true, saved: true })
  }

  rows.value = next
  verifyTls.value = collection.verify_tls !== false
  originalSecrets.value = [...secretNames]
}

watch(
  () => [props.visible, props.collection?.name, props.secretNames.join(',')],
  () => {
    if (props.visible) rebuild()
  },
  { immediate: true },
)

function add() {
  rows.value = [...rows.value, { name: '', value: '', secret: false, saved: false }]
}

function remove(index: number) {
  rows.value = rows.value.filter((_, position) => position !== index)
}

function close() {
  emit('update:visible', false)
}

function submit() {
  const variables: Record<string, string> = {}
  const secrets: string[] = []
  const secretValues: Record<string, string> = {}

  for (const row of rows.value) {
    const name = row.name.trim()
    if (!name) continue
    if (row.secret) {
      if (row.value || row.saved || originalSecrets.value.includes(name)) {
        secrets.push(name)
        if (row.value) secretValues[name] = row.value
      }
    } else {
      variables[name] = row.value
      if (originalSecrets.value.includes(name)) secretValues[name] = ''
    }
  }

  for (const name of originalSecrets.value) {
    if (!secrets.includes(name)) secretValues[name] = ''
  }

  emit('save', { variables, secrets, secretValues, verify_tls: verifyTls.value })
}
</script>

<template>
  <UiDialog :visible="visible" title="变量" :width="600" @update:visible="emit('update:visible', $event)">
    <div class="apitest-dialog vars">
      <div class="vars__head">
        <span class="vars__col-name">变量名</span>
        <span class="vars__col-value">值</span>
        <span class="vars__col-secret">密钥</span>
        <span class="vars__col-action" />
      </div>

      <div class="vars__list">
        <div v-for="(row, index) in rows" :key="index" class="vars__row">
          <UiInput v-model="row.name" placeholder="name" />
          <UiInput v-model="row.value" :placeholder="row.saved && !row.value ? '已保存' : 'value'" />
          <label class="vars__check">
            <input v-model="row.secret" type="checkbox" />
            密钥
          </label>
          <button type="button" class="vars__remove" title="删除变量" @click="remove(index)">
            <Trash2 :size="13" />
          </button>
        </div>
        <p v-if="!rows.length" class="vars__empty">还没有变量</p>
      </div>

      <div class="vars__foot">
        <button type="button" class="vars__add" @click="add">
          <Plus :size="12" />
          添加变量
        </button>
        <label class="vars__check vars__check--tls">
          <input v-model="verifyTls" type="checkbox" />
          校验证书
        </label>
      </div>
    </div>

    <template #actions>
      <UiButton @click="close">取消</UiButton>
      <UiButton variant="primary" @click="submit">保存</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.vars {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vars :deep(input[type='checkbox']) {
  width: 14px;
  height: 14px;
  accent-color: var(--accent);
}

.vars__head,
.vars__row {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(160px, 1.4fr) 64px 26px;
  gap: 8px;
  align-items: center;
}

.vars__head {
  color: var(--text-muted);
  font-size: 11.5px;
}

.vars__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  height: 300px;
  overflow-y: auto;
  padding-right: 2px;
}

.vars__check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
}

.vars__check--tls {
  margin-left: auto;
}

.vars__remove {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 30px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.vars__remove:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.vars__empty {
  margin: 12px 0;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.vars__foot {
  display: flex;
  align-items: center;
  gap: 12px;
}

.vars__add {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.vars__add:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
