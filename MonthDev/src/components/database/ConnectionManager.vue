<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue'
import { Database, Plus, Trash2, X, Zap } from 'lucide-vue-next'
import type { ConnectionInput, DbConnection, DbDriver } from '../../api/workbench'

const props = defineProps<{
  connections: DbConnection[]
  activeId: string
  startInCreate?: boolean
  busy?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', id: string): void
  (e: 'save', payload: ConnectionInput & { id?: string }): void
  (e: 'delete', id: string): void
  (e: 'test', id: string): void
}>()

const drivers: { value: DbDriver; label: string; port: number }[] = [
  { value: 'postgres', label: 'PostgreSQL', port: 5432 },
  { value: 'mysql', label: 'MySQL', port: 3306 },
  { value: 'sqlite', label: 'SQLite', port: 0 },
]

const driverLabels: Record<string, string> = {
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  sqlite: 'SQLite',
}

const creating = ref(false)
const form = reactive({
  name: '',
  driver: 'postgres' as DbDriver,
  host: '127.0.0.1',
  port: 5432,
  database: '',
  file_path: '',
  username: '',
  password: '',
  read_only: true,
})

const active = () => props.connections.find((item) => item.id === props.activeId) ?? null

function fill(item: DbConnection | null) {
  creating.value = item === null
  form.name = item?.name ?? ''
  form.driver = (item?.driver ?? 'postgres') as DbDriver
  form.host = item?.host ?? '127.0.0.1'
  form.port = item?.port ?? 5432
  form.database = item?.database ?? ''
  form.file_path = item?.file_path ?? ''
  form.username = item?.username ?? ''
  form.password = ''
  form.read_only = item?.read_only ?? true
}

function selectDriver(value: DbDriver) {
  form.driver = value
  const preset = drivers.find((item) => item.value === value)
  if (value !== 'sqlite' && (!form.port || form.port === 3306 || form.port === 5432)) {
    form.port = preset?.port ?? form.port
  }
}

function startCreate() {
  fill(null)
}

function select(item: DbConnection) {
  emit('select', item.id)
  fill(item)
}

function submit() {
  emit('save', {
    id: creating.value ? undefined : props.activeId,
    name: form.name.trim(),
    driver: form.driver,
    host: form.host.trim(),
    port: form.driver === 'sqlite' ? 0 : Number(form.port) || 0,
    database: form.database.trim(),
    file_path: form.file_path.trim(),
    username: form.username.trim(),
    password: form.password,
    read_only: form.read_only,
  })
}

watch(
  () => props.activeId,
  () => {
    if (creating.value) return
    const item = active()
    if (item) fill(item)
    else fill(null)
  },
)

onMounted(() => {
  if (props.startInCreate || !props.connections.length) {
    fill(null)
    return
  }
  fill(active())
})
</script>

<template>
  <div class="manager-mask" @click.self="emit('close')">
    <form class="manager" @submit.prevent="submit">
      <header class="manager__head">
        <h3 class="manager__title">数据库连接</h3>
        <button class="icon-btn" type="button" title="关闭" @click="emit('close')">
          <X :size="14" />
        </button>
      </header>

      <div class="manager__body">
        <aside class="manager__list">
          <div class="manager__list-head">
            <span class="manager__list-title">连接</span>
            <button class="icon-btn" type="button" title="新建连接" @click="startCreate">
              <Plus :size="13" />
            </button>
          </div>
          <div class="manager__items">
            <button
              v-for="item in connections"
              :key="item.id"
              class="manager__item"
              :class="{ 'is-active': !creating && item.id === activeId }"
              type="button"
              @click="select(item)"
            >
              <Database :size="12" />
              <span class="manager__item-name">{{ item.name }}</span>
              <span class="manager__item-driver">{{ driverLabels[item.driver] ?? item.driver }}</span>
            </button>
            <p v-if="!connections.length" class="manager__empty">还没有连接</p>
          </div>
        </aside>

        <section class="manager__form">
          <div class="form-grid">
            <label class="field">
              <span class="field__label">名称</span>
              <input v-model="form.name" class="field__input" type="text" required />
            </label>

            <label class="field">
              <span class="field__label">类型</span>
              <select
                class="field__input"
                :value="form.driver"
                @change="selectDriver(($event.target as HTMLSelectElement).value as DbDriver)"
              >
                <option v-for="item in drivers" :key="item.value" :value="item.value">
                  {{ item.label }}
                </option>
              </select>
            </label>

            <template v-if="form.driver === 'sqlite'">
              <label class="field field--wide">
                <span class="field__label">文件路径</span>
                <input
                  v-model="form.file_path"
                  class="field__input"
                  type="text"
                  placeholder="d:/data/app.db"
                  required
                />
              </label>
            </template>

            <template v-else>
              <label class="field">
                <span class="field__label">主机</span>
                <input v-model="form.host" class="field__input" type="text" required />
              </label>
              <label class="field">
                <span class="field__label">端口</span>
                <input v-model.number="form.port" class="field__input" type="number" min="1" />
              </label>
              <label class="field field--wide">
                <span class="field__label">数据库</span>
                <input v-model="form.database" class="field__input" type="text" required />
              </label>
              <label class="field">
                <span class="field__label">用户名</span>
                <input v-model="form.username" class="field__input" type="text" />
              </label>
              <label class="field">
                <span class="field__label">密码</span>
                <input
                  v-model="form.password"
                  class="field__input"
                  type="password"
                  :placeholder="!creating && active()?.has_password ? '留空不修改' : ''"
                />
              </label>
            </template>

            <label class="field field--inline">
              <input v-model="form.read_only" type="checkbox" />
              <span class="field__label">只读连接</span>
            </label>
          </div>
        </section>
      </div>

      <footer class="manager__foot">
        <div class="manager__foot-left">
          <button
            class="btn"
            type="button"
            :disabled="creating || !activeId"
            @click="emit('test', activeId)"
          >
            <Zap :size="12" />
            测试连接
          </button>
          <button
            class="btn"
            type="button"
            :disabled="creating || !activeId"
            @click="emit('delete', activeId)"
          >
            <Trash2 :size="12" />
            删除
          </button>
        </div>
        <div class="manager__foot-right">
          <button class="btn" type="button" @click="emit('close')">关闭</button>
          <button class="btn btn--primary" type="submit" :disabled="busy">
            {{ busy ? '保存中…' : '保存' }}
          </button>
        </div>
      </footer>
    </form>
  </div>
</template>

<style scoped>
.manager-mask {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--mask);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}

.manager {
  display: flex;
  flex-direction: column;
  width: 720px;
  max-width: calc(100vw - 32px);
  height: 460px;
  max-height: calc(100vh - 64px);
  background: var(--surface);
  border-radius: 8px;
  box-shadow: 0 18px 48px -18px rgba(15, 15, 15, 0.45);
}

.manager__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
}

.manager__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}

.manager__body {
  display: flex;
  flex: 1;
  gap: 10px;
  min-height: 0;
  padding: 10px;
}

.manager__list {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  width: 200px;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-muted);
}

.manager__list-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 30px;
  padding: 0 6px 0 10px;
  border-bottom: 1px solid var(--border);
}

.manager__list-title {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.manager__items {
  flex: 1;
  min-height: 0;
  padding: 4px;
  overflow-y: auto;
}

.manager__item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 28px;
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

.manager__item:hover {
  background: var(--surface-hover);
}

.manager__item.is-active {
  background: var(--surface-muted);
  color: var(--text);
}

.manager__item-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.manager__item-driver {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 10.5px;
}

.manager__empty {
  margin: 12px 0;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.manager__form {
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 2px 4px;
  overflow-y: auto;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 14px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.field--wide {
  grid-column: span 2;
}

.field--inline {
  flex-direction: row;
  grid-column: span 2;
  align-items: center;
  gap: 8px;
}

.field__label {
  font-size: 12px;
  color: var(--text-muted);
}

.field__input {
  box-sizing: border-box;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
}

.field__input:focus {
  outline: 1px solid var(--accent);
  border-color: var(--accent);
}

.manager__foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--border);
}

.manager__foot-left,
.manager__foot-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.btn {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}

.btn:hover:not(:disabled) {
  background: var(--surface-muted);
}

.btn--primary {
  border-color: var(--solid-bg);
  background: var(--solid-bg);
  color: var(--solid-text);
}

.btn--primary:hover:not(:disabled) {
  background: var(--inverse-bg);
}

.btn:disabled {
  opacity: 0.5;
  cursor: default;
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
