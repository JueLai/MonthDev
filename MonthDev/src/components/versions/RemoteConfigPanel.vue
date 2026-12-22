<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Cloud } from 'lucide-vue-next'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiButton from '../ui/UiButton.vue'
import UiSelect from '../ui/UiSelect.vue'
import type { GitAuthType, GitRemote, RemoteInput } from '../../api/git'

const props = withDefaults(
  defineProps<{
    remote: GitRemote | null
    saving?: boolean
    error?: string
    /** 新建远程时预填的名称（默认 origin），编辑时不起作用 */
    defaultName?: string
  }>(),
  {
    saving: false,
    error: '',
    defaultName: '',
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'save', input: RemoteInput): void
}>()

const authOptions: { label: string; value: GitAuthType }[] = [
  { label: '无认证', value: 'none' },
  { label: '用户名 + 密码', value: 'password' },
  { label: '用户名 + Token', value: 'token' },
  { label: 'SSH 私钥', value: 'ssh' },
]

const name = ref('')
const fetchUrl = ref('')
const pushUrl = ref('')
const authType = ref<string>('none')
const username = ref('')
const secret = ref('')
const keyPath = ref('')
const passphrase = ref('')
const clearSecret = ref(false)
const clearPassphrase = ref(false)

const isEdit = computed(() => Boolean(props.remote))
const title = computed(() => (isEdit.value ? '编辑远程' : '添加远程'))
const isHttpAuth = computed(
  () => authType.value === 'password' || authType.value === 'token',
)
const canReuseSecret = computed(
  () => Boolean(props.remote?.has_secret && props.remote.auth_type === authType.value),
)
const canReusePassphrase = computed(
  () => Boolean(props.remote?.has_passphrase && props.remote.auth_type === 'ssh'),
)
const secretLabel = computed(() => (authType.value === 'token' ? '访问令牌' : '密码'))
const secretPlaceholder = computed(() => {
  if (canReuseSecret.value) return '已保存，留空不修改'
  return authType.value === 'token' ? '访问令牌' : '密码'
})
const passphrasePlaceholder = computed(() =>
  canReusePassphrase.value ? '已保存，留空不修改' : '私钥口令（可选）',
)

const canSave = computed(() => {
  if (!name.value.trim() || !fetchUrl.value.trim()) return false
  if (isHttpAuth.value && !secret.value && !canReuseSecret.value) return false
  if (authType.value === 'ssh' && !keyPath.value.trim()) return false
  return true
})

watch(
  () => props.remote,
  (remote) => {
    name.value = remote?.name ?? props.defaultName
    fetchUrl.value = remote?.fetch_url ?? ''
    pushUrl.value =
      remote && remote.push_url !== remote.fetch_url ? remote.push_url : ''
    authType.value = remote?.auth_type ?? 'none'
    username.value = remote?.username ?? ''
    keyPath.value = remote?.key_path ?? ''
    secret.value = ''
    passphrase.value = ''
    clearSecret.value = false
    clearPassphrase.value = false
  },
  { immediate: true },
)

function handleVisible(value: boolean) {
  if (!value) emit('close')
}

function submit() {
  if (!canSave.value) return
  emit('save', {
    name: name.value.trim(),
    fetch_url: fetchUrl.value.trim(),
    push_url: pushUrl.value.trim(),
    auth_type: authType.value as GitAuthType,
    username: isHttpAuth.value ? username.value.trim() : '',
    secret: isHttpAuth.value ? secret.value : '',
    key_path: authType.value === 'ssh' ? keyPath.value.trim() : '',
    passphrase: authType.value === 'ssh' ? passphrase.value : '',
    clear_secret: clearSecret.value,
    clear_passphrase: clearPassphrase.value,
  })
}
</script>

<template>
  <UiDialog
    :visible="true"
    :title="title"
    :icon="Cloud"
    :width="420"
    :close-on-mask="!saving"
    @update:visible="handleVisible"
  >
    <div class="form">
      <label class="field">
        <span>名称</span>
        <UiInput v-model="name" placeholder="origin" :disabled="saving" />
      </label>
      <label class="field">
        <span>仓库地址</span>
        <UiInput v-model="fetchUrl" placeholder="https://github.com/owner/repo.git" :disabled="saving" />
      </label>
      <label class="field">
        <span>推送地址</span>
        <UiInput v-model="pushUrl" placeholder="默认与仓库地址相同" :disabled="saving" />
      </label>
      <label class="field">
        <span>认证方式</span>
        <UiSelect v-model="authType" :options="authOptions" :disabled="saving" />
      </label>

      <template v-if="isHttpAuth">
        <label class="field">
          <span>用户名</span>
          <UiInput v-model="username" placeholder="HTTPS 认证用户名" :disabled="saving" />
        </label>
        <label class="field">
          <span>{{ secretLabel }}</span>
          <UiInput v-model="secret" type="password" :placeholder="secretPlaceholder" :disabled="saving" />
        </label>
        <label v-if="canReuseSecret" class="field-check">
          <input v-model="clearSecret" type="checkbox" :disabled="saving" />
          <span>清除已保存的{{ secretLabel }}</span>
        </label>
      </template>

      <template v-else-if="authType === 'ssh'">
        <label class="field">
          <span>私钥路径</span>
          <UiInput v-model="keyPath" placeholder="C:/Users/you/.ssh/id_ed25519" :disabled="saving" />
        </label>
        <label class="field">
          <span>私钥口令</span>
          <UiInput v-model="passphrase" type="password" :placeholder="passphrasePlaceholder" :disabled="saving" />
        </label>
        <label v-if="canReusePassphrase" class="field-check">
          <input v-model="clearPassphrase" type="checkbox" :disabled="saving" />
          <span>清除已保存的口令</span>
        </label>
      </template>

      <p v-if="error" class="form__error">{{ error }}</p>
    </div>

    <template #actions>
      <UiButton variant="ghost" :disabled="saving" @click="emit('close')">取消</UiButton>
      <UiButton variant="primary" :loading="saving" :disabled="!canSave" @click="submit">
        保存
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.field > span {
  color: var(--text-muted);
  font-size: 13px;
}

.field :deep(.ui-select) {
  width: 100%;
}

.field-check {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
}

.field-check input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--text);
}

.form__error {
  margin: 0;
  color: var(--danger);
  font-size: 13px;
  line-height: 1.5;
}
</style>
