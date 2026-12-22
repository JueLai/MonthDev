<script setup lang="ts">
import { ref, watch } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import type {
  ApiCollection,
  AuthConfig,
  AuthType,
  SetupConfig,
} from '../../api/apiTests'
import KeyValueEditor from './KeyValueEditor.vue'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiPassword from '../ui/UiPassword.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiTextarea from '../ui/UiTextarea.vue'

const props = defineProps<{
  visible: boolean
  collection: ApiCollection | null
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'save', payload: { auth: AuthConfig; setup: SetupConfig | null }): void
}>()

type Tab = 'auth' | 'setup'

interface ExtractRow {
  name: string
  source: 'json' | 'header' | 'cookie'
  target: string
}

const tab = ref<Tab>('auth')
const authType = ref<AuthType>('none')
const auth = ref<AuthConfig>({ type: 'none' })
const setupEnabled = ref(false)
const method = ref('POST')
const path = ref('')
const headers = ref<Record<string, string>>({})
const bodyType = ref<'none' | 'json' | 'raw'>('json')
const bodyContent = ref('')
const extractRows = ref<ExtractRow[]>([])

const authOptions = [
  { value: 'none', label: '无鉴权' },
  { value: 'basic', label: 'Basic' },
  { value: 'bearer', label: 'Bearer' },
  { value: 'apiKey', label: 'API Key' },
]

const methodOptions = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((value) => ({
  value,
  label: value,
}))

const bodyOptions = [
  { value: 'none', label: '无' },
  { value: 'json', label: 'JSON' },
  { value: 'raw', label: '文本' },
]

const sourceOptions = [
  { value: 'json', label: 'JSON' },
  { value: 'header', label: '响应头' },
  { value: 'cookie', label: 'Cookie' },
]

function load() {
  const collection = props.collection
  if (!collection) return
  const config = collection.auth ?? { type: 'none' }
  auth.value = { ...config, type: config.type === 'inherit' ? 'none' : config.type }
  authType.value = auth.value.type

  const setup = collection.setup
  setupEnabled.value = Boolean(setup?.request)
  method.value = setup?.request?.method ?? 'POST'
  path.value = setup?.request?.path ?? ''
  headers.value = { ...(setup?.request?.headers ?? {}) }
  bodyType.value = setup?.request?.body?.type ?? 'none'
  bodyContent.value = setup?.request?.body?.content ?? ''

  extractRows.value = Object.entries(setup?.extract ?? {}).map(([name, rule]) => {
    if (typeof rule === 'string') return { name, source: 'json', target: rule }
    return {
      name,
      source: rule.from,
      target: rule.from === 'json' ? rule.path ?? '' : rule.name ?? '',
    }
  })
}

watch(
  () => [props.visible, props.collection?.name],
  () => {
    if (props.visible) load()
  },
  { immediate: true },
)

function setAuthType(value?: string) {
  const type = (value || 'none') as AuthType
  authType.value = type
  auth.value = { type, in: 'header' }
}

function addExtract() {
  extractRows.value = [
    ...extractRows.value,
    { name: '', source: 'json', target: '' },
  ]
}

function removeExtract(index: number) {
  extractRows.value = extractRows.value.filter((_, position) => position !== index)
}

function submit() {
  const extract: Record<string, string | { from: 'json' | 'header' | 'cookie'; path?: string; name?: string }> = {}
  for (const row of extractRows.value) {
    const name = row.name.trim()
    const target = row.target.trim()
    if (!name || !target) continue
    if (row.source === 'json') extract[name] = target
    else extract[name] = { from: row.source, name: target }
  }

  const setup: SetupConfig | null = setupEnabled.value
    ? {
        request: {
          name: '登录前置',
          protocol: 'http',
          method: method.value,
          path: path.value,
          headers: headers.value,
          query: {},
          body: { type: bodyType.value, content: bodyContent.value },
          assertions: [],
        },
        extract,
      }
    : null

  emit('save', { auth: auth.value, setup })
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="集合设置"
    :width="680"
    @update:visible="emit('update:visible', $event)"
  >
    <nav class="apitest-dialog settings__tabs">
      <button
        type="button"
        class="settings__tab"
        :class="{ 'is-active': tab === 'auth' }"
        @click="tab = 'auth'"
      >
        鉴权
      </button>
      <button
        type="button"
        class="settings__tab"
        :class="{ 'is-active': tab === 'setup' }"
        @click="tab = 'setup'"
      >
        登录前置
      </button>
    </nav>

    <div class="apitest-dialog settings__body">
      <template v-if="tab === 'auth'">
        <div class="settings__row">
          <span class="settings__label">类型</span>
          <UiSelect menu-class="apitest-menu" :model-value="authType" :options="authOptions" @update:model-value="setAuthType" />
        </div>

        <template v-if="authType === 'basic'">
          <div class="settings__row">
            <span class="settings__label">用户名</span>
            <UiInput
              :model-value="auth.username ?? ''"
              placeholder="{{username}}"
              @update:model-value="auth.username = $event"
            />
          </div>
          <div class="settings__row">
            <span class="settings__label">密码</span>
            <UiPassword
              :model-value="auth.password ?? ''"
              placeholder="{{password}}"
              @update:model-value="auth.password = $event"
            />
          </div>
        </template>

        <template v-else-if="authType === 'bearer'">
          <div class="settings__row">
            <span class="settings__label">Token</span>
            <UiPassword
              :model-value="auth.token ?? ''"
              placeholder="{{token}}"
              @update:model-value="auth.token = $event"
            />
          </div>
        </template>

        <template v-else-if="authType === 'apiKey'">
          <div class="settings__row">
            <span class="settings__label">名称</span>
            <UiInput
              :model-value="auth.name ?? ''"
              placeholder="X-API-Key"
              @update:model-value="auth.name = $event"
            />
          </div>
          <div class="settings__row">
            <span class="settings__label">值</span>
            <UiPassword
              :model-value="auth.value ?? ''"
              placeholder="{{apiKey}}"
              @update:model-value="auth.value = $event"
            />
          </div>
          <div class="settings__row">
            <span class="settings__label">位置</span>
            <UiSelect menu-class="apitest-menu"
              :model-value="auth.in ?? 'header'"
              :options="[
                { value: 'header', label: '请求头' },
                { value: 'query', label: '查询参数' },
              ]"
              @update:model-value="auth.in = $event as 'header' | 'query'"
            />
          </div>
        </template>
      </template>

      <template v-else>
        <label class="settings__check">
          <input v-model="setupEnabled" type="checkbox" />
          启用登录前置
        </label>

        <template v-if="setupEnabled">
          <div class="settings__inline">
            <UiSelect menu-class="apitest-menu"
              :model-value="method"
              :options="methodOptions"
              @update:model-value="method = $event ?? 'POST'"
            />
            <UiInput v-model="path" placeholder="/api/login" />
          </div>

          <div class="settings__block">
            <span class="settings__title">请求头</span>
            <KeyValueEditor v-model="headers" />
          </div>

          <div class="settings__block">
            <div class="settings__head">
              <span class="settings__title">请求体</span>
              <UiSelect menu-class="apitest-menu"
                :model-value="bodyType"
                :options="bodyOptions"
                @update:model-value="bodyType = ($event as 'none' | 'json' | 'raw') ?? 'none'"
              />
            </div>
            <UiTextarea v-if="bodyType !== 'none'" v-model="bodyContent" :rows="4" />
          </div>

          <div class="settings__block">
            <div class="settings__head">
              <span class="settings__title">提取变量</span>
              <button type="button" class="settings__add" @click="addExtract">
                <Plus :size="12" />
                添加
              </button>
            </div>

            <div v-if="extractRows.length" class="extract__head">
              <span>变量名</span>
              <span>来源</span>
              <span>路径或名称</span>
              <span />
            </div>
            <div v-for="(row, index) in extractRows" :key="index" class="extract__row">
              <UiInput
                :model-value="row.name"
                placeholder="变量名"
                @update:model-value="row.name = $event"
              />
              <UiSelect menu-class="apitest-menu"
                :model-value="row.source"
                :options="sourceOptions"
                @update:model-value="row.source = ($event || 'json') as ExtractRow['source']"
              />
              <UiInput
                :model-value="row.target"
                :placeholder="row.source === 'json' ? '$.data.token' : '名称'"
                @update:model-value="row.target = $event"
              />
              <button type="button" class="extract__remove" @click="removeExtract(index)">
                <Trash2 :size="13" />
              </button>
            </div>
            <p v-if="!extractRows.length" class="settings__empty">还没有提取规则</p>
          </div>
        </template>
      </template>
    </div>

    <template #actions>
      <UiButton @click="emit('update:visible', false)">取消</UiButton>
      <UiButton variant="primary" @click="submit">保存</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
/* 标签页：下划线指示，不用胶囊底色 */
.settings__tabs {
  display: flex;
  gap: 4px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--border);
}

.settings__tab {
  position: relative;
  height: 36px;
  padding: 0 8px;
  border: none;
  background: transparent;
  color: var(--text-subtle);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}

.settings__tab:hover {
  color: var(--text);
}

.settings__tab.is-active {
  color: var(--text);
  font-weight: 500;
}

.settings__tab.is-active::after {
  content: '';
  position: absolute;
  right: 6px;
  bottom: -1px;
  left: 6px;
  height: 2px;
  background: var(--text);
}

.settings__body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 420px;
  overflow-y: auto;
  padding-right: 4px;
}

.settings__row {
  display: grid;
  grid-template-columns: 72px minmax(0, 320px);
  gap: 10px;
  align-items: center;
}

.settings__label,
.settings__title {
  color: var(--text-muted);
  font-size: 12px;
}

.settings__check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  font-size: 13px;
}

.settings__check :deep(input[type='checkbox']) {
  width: 14px;
  height: 14px;
  accent-color: var(--accent);
}

.settings__inline {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 8px;
}

.settings__inline :deep(.ui-select) {
  width: 100%;
  min-width: 0;
}

.settings__block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.settings__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.settings__add {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.settings__add:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.extract__head,
.extract__row {
  display: grid;
  grid-template-columns: minmax(100px, 1fr) 110px minmax(120px, 1.4fr) 26px;
  gap: 6px;
  align-items: center;
}

.extract__head {
  padding: 0 2px;
  color: var(--text-muted);
  font-size: 11.5px;
}

.extract__row :deep(.ui-select) {
  width: 100%;
  min-width: 0;
}

.extract__remove {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 28px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.extract__remove:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.settings__empty {
  margin: 4px 0;
  color: var(--text-subtle);
  font-size: 12px;
}
</style>
