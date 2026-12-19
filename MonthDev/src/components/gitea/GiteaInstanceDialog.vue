<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Server } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiPassword from '../ui/UiPassword.vue'
import UiSelect from '../ui/UiSelect.vue'
import { getErrorMessage } from '../../api/client'
import {
  createGiteaInstance,
  deleteGiteaInstance,
  testGiteaConnection,
  updateGiteaInstance,
  type GiteaInstance,
  type GiteaInstanceInput,
} from '../../api/gitea'

const props = defineProps<{
  visible: boolean
  instance: GiteaInstance | null
}>()

const emit = defineEmits<{
  (event: 'update:visible', value: boolean): void
  (event: 'changed'): void
}>()

const authOptions = [
  { label: 'Personal Access Token', value: 'token' },
  { label: '账号 + 密码', value: 'basic' },
]

const name = ref('')
const baseUrl = ref('')
const authType = ref<'token' | 'basic'>('token')
const username = ref('')
const secret = ref('')
const busy = ref(false)
const testing = ref(false)
const error = ref('')
const hint = ref('')

const editing = computed(() => Boolean(props.instance))

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    error.value = ''
    hint.value = ''
    name.value = props.instance?.name ?? ''
    baseUrl.value = props.instance?.base_url ?? ''
    authType.value = props.instance?.auth_type ?? 'token'
    username.value = props.instance?.username ?? ''
    secret.value = ''
  },
)

function payload(): GiteaInstanceInput {
  return {
    name: name.value,
    base_url: baseUrl.value,
    auth_type: authType.value,
    username: username.value,
    secret: secret.value,
  }
}

function validate(requireSecret: boolean) {
  if (!name.value.trim()) return '请填写实例名称'
  if (!baseUrl.value.trim()) return '请填写 Gitea 地址'
  if (authType.value === 'basic' && !username.value.trim()) return '账号密码认证需要填写用户名'
  if (requireSecret && !secret.value) return '请填写 Token 或密码'
  return ''
}

async function test() {
  if (testing.value) return
  error.value = ''
  hint.value = ''
  const problem = validate(!editing.value)
  if (problem) {
    error.value = problem
    return
  }

  testing.value = true
  try {
    const user = await testGiteaConnection({
      ...payload(),
      id: props.instance?.id ?? '',
    })
    hint.value = `连接成功：${user.name || user.login}`
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    testing.value = false
  }
}

async function save() {
  if (busy.value) return
  error.value = ''
  hint.value = ''
  const problem = validate(!editing.value)
  if (problem) {
    error.value = problem
    return
  }

  busy.value = true
  try {
    if (props.instance) await updateGiteaInstance(props.instance.id, payload())
    else await createGiteaInstance(payload())
    emit('changed')
    emit('update:visible', false)
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    busy.value = false
  }
}

async function remove() {
  if (!props.instance || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await deleteGiteaInstance(props.instance.id)
    emit('changed')
    emit('update:visible', false)
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UiDialog
    :visible="visible"
    :title="editing ? '编辑 Gitea 实例' : '接入 Gitea'"
    :icon="Server"
    :width="480"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="gitea-form">
      <label class="gitea-form__row">
        <span class="gitea-form__label">名称</span>
        <UiInput v-model="name" placeholder="例如 公司 Gitea" />
      </label>

      <label class="gitea-form__row">
        <span class="gitea-form__label">地址</span>
        <UiInput v-model="baseUrl" placeholder="http://10.0.0.1:3000" />
      </label>

      <div class="gitea-form__row">
        <span class="gitea-form__label">认证方式</span>
        <UiSelect v-model="authType" :options="authOptions" />
      </div>

      <label v-if="authType === 'basic'" class="gitea-form__row">
        <span class="gitea-form__label">用户名</span>
        <UiInput v-model="username" placeholder="Gitea 登录账号" />
      </label>

      <div class="gitea-form__row">
        <span class="gitea-form__label">{{ authType === 'basic' ? '密码' : 'Token' }}</span>
        <UiPassword
          v-model="secret"
          :placeholder="
            editing
              ? '留空表示不修改已保存的凭据'
              : authType === 'basic'
                ? '登录密码'
                : '账号设置里生成的访问令牌'
          "
        />
      </div>

      <p v-if="error" class="gitea-form__error">{{ error }}</p>
      <p v-else-if="hint" class="gitea-form__hint">{{ hint }}</p>
    </div>

    <template #actions>
      <UiButton v-if="editing" variant="danger" :disabled="busy" @click="remove">删除</UiButton>
      <span class="gitea-form__spacer" />
      <UiButton variant="secondary" :loading="testing" :disabled="busy" @click="test">
        测试连接
      </UiButton>
      <UiButton variant="primary" :loading="busy" @click="save">保存</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.gitea-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.gitea-form__row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* 弹窗里的输入控件铺满整行，密码框默认固定 240px */
.gitea-form :deep(.ui-password),
.gitea-form :deep(.ui-select) {
  width: 100%;
}

.gitea-form__label {
  color: var(--text-muted);
  font-size: 12px;
}

.gitea-form__error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.6;
}

.gitea-form__hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}

.gitea-form__spacer {
  flex: 1;
}
</style>
