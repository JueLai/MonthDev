<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Pencil, Server, Trash2 } from 'lucide-vue-next'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiPassword from '../ui/UiPassword.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiButton from '../ui/UiButton.vue'
import type { SshAuthType, SshHost, SshHostInput } from '../../api/ssh'

const props = withDefaults(
  defineProps<{
    visible: boolean
    hosts: SshHost[]
    busy?: boolean
  }>(),
  {
    busy: false,
  },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'connect', target: SshHostInput, save: boolean): void
  (e: 'update-host', id: string, target: SshHostInput): void
  (e: 'delete-host', id: string): void
}>()

const mode = ref<'saved' | 'new'>('saved')
const selectedId = ref('')
const editingId = ref('')

const host = ref('')
const port = ref('22')
const username = ref('')
const authType = ref('agent')
const keyPath = ref('')
const password = ref('')
const remoteDir = ref('')
const name = ref('')
const save = ref(true)

const authOptions = [
  { label: 'SSH Agent', value: 'agent' },
  { label: '私钥文件', value: 'key' },
  { label: '密码', value: 'password' },
]

const selected = computed(() => props.hosts.find((item) => item.id === selectedId.value) ?? null)

const formValid = computed(() => {
  if (!host.value.trim()) return false
  if (authType.value === 'key' && !keyPath.value.trim()) return false
  return true
})

function resetForm() {
  editingId.value = ''
  host.value = ''
  port.value = '22'
  username.value = ''
  authType.value = 'agent'
  keyPath.value = ''
  password.value = ''
  remoteDir.value = ''
  name.value = ''
  save.value = true
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    mode.value = props.hosts.length ? 'saved' : 'new'
    selectedId.value = props.hosts[0]?.id ?? ''
    resetForm()
  },
)

watch(
  () => props.hosts,
  (hosts) => {
    if (!selectedId.value || !hosts.some((item) => item.id === selectedId.value)) {
      selectedId.value = hosts[0]?.id ?? ''
    }
  },
)

function close() {
  if (props.busy) return
  emit('update:visible', false)
}

function connectSaved() {
  const target = selected.value
  if (!target || props.busy) return
  emit(
    'connect',
    {
      name: target.name,
      host: target.host,
      port: target.port,
      username: target.username,
      auth_type: target.auth_type,
      key_path: target.key_path,
      host_id: target.id,
      remote_dir: target.remote_dir,
    },
    false,
  )
}

function connectNew() {
  if (!formValid.value || props.busy) return
  const parsed = Number(port.value)
  const input: SshHostInput = {
    name: name.value.trim(),
    host: host.value.trim(),
    port: Number.isFinite(parsed) && parsed > 0 ? parsed : 22,
    username: username.value.trim(),
    auth_type: authType.value as SshAuthType,
    key_path: keyPath.value.trim(),
    password: authType.value === 'password' ? password.value : '',
    remote_dir: remoteDir.value.trim(),
  }

  if (editingId.value) {
    const id = editingId.value
    editingId.value = ''
    selectedId.value = id
    mode.value = 'saved'
    emit('update-host', id, input)
    return
  }
  emit('connect', input, save.value)
}

function editHost(item: SshHost) {
  editingId.value = item.id
  host.value = item.host
  port.value = String(item.port)
  username.value = item.username
  authType.value = item.auth_type
  keyPath.value = item.key_path
  password.value = ''
  remoteDir.value = item.remote_dir
  name.value = item.name === item.host ? '' : item.name
  mode.value = 'new'
}

function defaultName(item: SshHost) {
  return item.username ? `${item.username}@${item.host}` : item.host
}

function addressOf(item: SshHost) {
  return `${item.username ? `${item.username}@` : ''}${item.host}:${item.port}`
}

function openNew() {
  if (editingId.value) resetForm()
  mode.value = 'new'
}

function openSaved() {
  if (editingId.value) resetForm()
  mode.value = 'saved'
}

function submit() {
  if (mode.value === 'saved') connectSaved()
  else connectNew()
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="SSH 连接"
    :icon="Server"
    :width="520"
    :close-on-mask="!busy"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="ssh">
      <div class="ssh__tabs" role="tablist">
        <button
          type="button"
          role="tab"
          class="ssh__tab"
          :class="{ 'is-active': mode === 'saved' }"
          :aria-selected="mode === 'saved'"
          @click="openSaved"
        >
          已保存
          <span class="ssh__count">{{ hosts.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="ssh__tab"
          :class="{ 'is-active': mode === 'new' }"
          :aria-selected="mode === 'new'"
          @click="openNew"
        >
          {{ editingId ? '编辑主机' : '新建连接' }}
        </button>
      </div>

      <div v-if="mode === 'saved'" class="ssh__list">
        <div v-if="!hosts.length" class="ssh__empty">
          <p>还没有保存的主机</p>
          <button type="button" class="ssh__empty-action" @click="openNew">新建连接</button>
        </div>
        <div
          v-for="item in hosts"
          :key="item.id"
          class="ssh__host"
          :class="{ 'is-active': item.id === selectedId }"
          role="button"
          tabindex="0"
          @click="selectedId = item.id"
          @dblclick="connectSaved"
          @keydown.enter.prevent="selectedId = item.id"
        >
          <div class="ssh__host-main">
            <span class="ssh__host-name">{{ item.name }}</span>
            <span v-if="item.name !== defaultName(item)" class="ssh__host-addr">
              {{ addressOf(item) }}
            </span>
          </div>
          <span v-if="item.auth_type === 'key'" class="ssh__host-tag">密钥</span>
          <span
            v-else-if="item.auth_type === 'password' && item.has_password"
            class="ssh__host-tag"
          >
            密码已保存
          </span>
          <span v-else-if="item.auth_type === 'agent'" class="ssh__host-tag">Agent</span>
          <div class="ssh__host-actions">
            <button
              type="button"
              class="ssh__action"
              title="编辑主机"
              @click.stop="editHost(item)"
            >
              <Pencil :size="13" />
            </button>
            <button
              type="button"
              class="ssh__action ssh__action--danger"
              title="删除主机"
              @click.stop="emit('delete-host', item.id)"
            >
              <Trash2 :size="13" />
            </button>
          </div>
        </div>
      </div>

      <div v-else class="form">
        <div class="form__row">
          <label class="field field--grow">
            <span>主机地址</span>
            <UiInput
              v-model="host"
              placeholder="192.168.1.10 或 example.com（不要带 http://）"
              :disabled="busy"
            />
          </label>
          <label class="field field--port">
            <span>端口</span>
            <UiInput v-model="port" type="number" placeholder="22" :disabled="busy" />
          </label>
        </div>

        <label class="field">
          <span>用户名</span>
          <UiInput v-model="username" placeholder="root" :disabled="busy" />
        </label>

        <label class="field">
          <span>认证方式</span>
          <UiSelect v-model="authType" :options="authOptions" :disabled="busy" />
        </label>

        <label v-if="authType === 'key'" class="field">
          <span>私钥路径</span>
          <UiInput
            v-model="keyPath"
            placeholder="C:\Users\you\.ssh\id_ed25519"
            :disabled="busy"
          />
        </label>

        <label v-if="authType === 'password'" class="field">
          <span>密码</span>
          <UiPassword
            v-model="password"
            :placeholder="editingId ? '留空则保持已保存密码' : '留空则连接后手动输入'"
            :disabled="busy"
          />
        </label>

        <label class="field">
          <span>远程目录</span>
          <UiInput v-model="remoteDir" placeholder="/home/user/project" :disabled="busy" />
        </label>

        <label v-if="!editingId" class="check">
          <input v-model="save" type="checkbox" :disabled="busy" />
          <span>保存主机，方便下次连接</span>
        </label>

        <label v-if="editingId || save" class="field">
          <span>名称</span>
          <UiInput v-model="name" placeholder="留空则使用 用户名@主机" :disabled="busy" />
        </label>
      </div>
    </div>

    <template #actions>
      <UiButton variant="ghost" :disabled="busy" @click="close">取消</UiButton>
      <UiButton
        v-if="editingId"
        variant="primary"
        :loading="busy"
        :disabled="!formValid"
        @click="submit"
      >
        保存
      </UiButton>
      <UiButton
        v-else
        variant="primary"
        :loading="busy"
        :disabled="mode === 'saved' ? !selected : !formValid"
        @click="submit"
      >
        连接
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.ssh {
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 344px;
}

@media (max-height: 640px) {
  .ssh {
    height: 248px;
  }
}

.ssh__tabs {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: 4px;
  background: var(--surface-hover);
}

.ssh__tab {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ssh__tab.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--border);
}

.ssh__count {
  min-width: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--surface-hover);
  font-size: 11px;
  line-height: 16px;
}

.ssh__list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow-y: auto;
}

.ssh__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  margin: auto 0;
  padding: 32px 0;
  color: var(--text-subtle);
  font-size: 13px;
}

.ssh__empty p {
  margin: 0;
}

.ssh__empty-action {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.ssh__empty-action:hover {
  border-color: var(--border-strong);
  background: var(--surface-hover);
}

.ssh__host {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 4px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ssh__host:hover {
  background: var(--surface-hover);
}

.ssh__host.is-active {
  border-color: var(--border);
  background: var(--bg);
}

.ssh__host-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ssh__host-name {
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ssh__host-addr {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ssh__host-tag {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
}

.ssh__host-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
}

.ssh__action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ssh__action:hover {
  background: var(--surface);
  color: var(--text);
}

.ssh__action--danger:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.form {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding-right: 2px;
  overflow-y: auto;
}

.form__row {
  display: flex;
  gap: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.field--grow {
  flex: 1;
  min-width: 0;
}

.field--port {
  width: 96px;
  flex-shrink: 0;
}

.field > span {
  color: var(--text-muted);
  font-size: 13px;
}

.field :deep(.ui-select) {
  width: 100%;
}

.field :deep(.ui-password) {
  width: 100%;
}

.check {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--text);
  font-size: 13px;
  cursor: pointer;
}

.check input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--text);
}
</style>
