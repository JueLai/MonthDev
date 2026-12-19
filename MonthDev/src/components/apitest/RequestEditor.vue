<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type {
  ApiCollection,
  ApiRequest,
  Assertion,
  AuthConfig,
  AuthType,
  BodyConfig,
  Protocol,
  Step,
} from '../../api/apiTests'
import UiButton from '../ui/UiButton.vue'
import UiInput from '../ui/UiInput.vue'
import UiPassword from '../ui/UiPassword.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiNumberInput from '../ui/UiNumberInput.vue'
import MonacoEditor from '../editor/MonacoEditor.vue'
import KeyValueEditor from './KeyValueEditor.vue'
import AssertionEditor from './AssertionEditor.vue'
import StepEditor from './StepEditor.vue'

const props = defineProps<{
  request: ApiRequest
  collection: ApiCollection
  sending?: boolean
}>()

const emit = defineEmits<{
  (e: 'send'): void
}>()

type Tab = 'request' | 'session' | 'auth' | 'assertions'

const tab = ref<Tab>(props.request.protocol === 'http' ? 'request' : 'session')

const protocolOptions = [
  { value: 'http', label: 'HTTP' },
  { value: 'ws', label: 'WebSocket' },
  { value: 'sse', label: 'SSE' },
]

const methodOptions = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map(
  (value) => ({ value, label: value }),
)

const bodyOptions = [
  { value: 'none', label: '无' },
  { value: 'json', label: 'JSON' },
  { value: 'raw', label: '文本' },
]

const authOptions = [
  { value: 'inherit', label: '继承集合' },
  { value: 'none', label: '无鉴权' },
  { value: 'basic', label: 'Basic' },
  { value: 'bearer', label: 'Bearer' },
  { value: 'apiKey', label: 'API Key' },
]

const tabs = computed<{ key: Tab; label: string }[]>(() =>
  props.request.protocol === 'http'
    ? [
        { key: 'request', label: '请求' },
        { key: 'auth', label: '鉴权' },
        { key: 'assertions', label: '断言' },
      ]
    : [
        { key: 'session', label: '配置' },
        { key: 'auth', label: '鉴权' },
      ],
)

const authType = computed(() => props.request.auth?.type ?? 'inherit')
const bodyType = computed(() => props.request.body?.type ?? 'none')
const assertions = computed<Assertion[]>(() => props.request.assertions ?? [])
const steps = computed<Step[]>(() => props.request.steps ?? [])
const maxDuration = computed(() => props.request.max_duration ?? 30000)

function resetTab() {
  tab.value = props.request.protocol === 'http' ? 'request' : 'session'
}

watch(() => props.request.id, resetTab)
watch(
  () => props.request.protocol,
  () => {
    if (!tabs.value.some((item) => item.key === tab.value)) resetTab()
  },
)

function setProtocol(value?: string) {
  const protocol = (value || 'http') as Protocol
  props.request.protocol = protocol
  if (protocol === 'http') {
    props.request.method = props.request.method || 'GET'
    props.request.body = props.request.body ?? { type: 'none', content: '' }
    props.request.assertions = props.request.assertions ?? [{ type: 'status', op: 'eq', value: 200 }]
    props.request.timeout = props.request.timeout ?? 30
  } else {
    props.request.steps = props.request.steps ?? [{ type: 'expect', timeout: 3000, json: '$.' }]
    props.request.max_duration = props.request.max_duration ?? (protocol === 'ws' ? 300000 : 30000)
  }
}

function ensureBody(): BodyConfig {
  if (!props.request.body) props.request.body = { type: 'none', content: '' }
  return props.request.body
}

function setBodyType(value?: string) {
  ensureBody().type = (value || 'none') as BodyConfig['type']
}

function setBodyContent(value: string) {
  ensureBody().content = value
}

function setAuthType(value?: string) {
  const type = (value || 'inherit') as AuthType
  if (type === 'inherit') {
    props.request.auth = null
    return
  }
  props.request.auth = { ...(props.request.auth ?? {}), type, in: 'header' }
}

function updateAuth(patch: Partial<AuthConfig>) {
  props.request.auth = {
    ...(props.request.auth ?? { type: 'none' }),
    in: 'header',
    ...patch,
  }
}

function setAssertions(value: Assertion[]) {
  props.request.assertions = value
}

function setSteps(value: Step[]) {
  props.request.steps = value
}
</script>

<template>
  <div class="req">
    <header class="req__bar">
      <input v-model="request.name" class="req__name" type="text" placeholder="请求名称" />
      <div class="req__select req__select--protocol">
        <UiSelect
          :model-value="request.protocol"
          :options="protocolOptions"
          @update:model-value="setProtocol"
        />
      </div>
      <div v-if="request.protocol === 'http'" class="req__select req__select--method">
        <UiSelect
          :model-value="request.method ?? 'GET'"
          :options="methodOptions"
          @update:model-value="request.method = $event"
        />
      </div>
      <div class="req__url">
        <UiInput v-model="request.path" placeholder="http://127.0.0.1:8000/users 或 /users" />
      </div>
      <UiButton
        v-if="request.protocol === 'http'"
        variant="primary"
        :loading="sending"
        title="Ctrl/⌘ + Enter 发送"
        @click="emit('send')"
      >
        {{ sending ? '发送中' : '发送' }}
      </UiButton>
    </header>

    <nav class="req__tabs">
      <button
        v-for="item in tabs"
        :key="item.key"
        type="button"
        class="req__tab"
        :class="{ 'is-active': tab === item.key }"
        @click="tab = item.key"
      >
        {{ item.label }}
      </button>
    </nav>

    <div class="req__body">
      <section v-if="tab === 'auth'" class="section">
        <div class="section__row">
          <span class="section__label">类型</span>
          <UiSelect :model-value="authType" :options="authOptions" @update:model-value="setAuthType" />
        </div>

        <template v-if="authType === 'basic'">
          <div class="section__row">
            <span class="section__label">用户名</span>
            <UiInput
              :model-value="request.auth?.username ?? ''"
              placeholder="{{username}}"
              @update:model-value="updateAuth({ username: $event })"
            />
          </div>
          <div class="section__row">
            <span class="section__label">密码</span>
            <UiPassword
              :model-value="request.auth?.password ?? ''"
              placeholder="{{password}}"
              @update:model-value="updateAuth({ password: $event })"
            />
          </div>
        </template>

        <template v-else-if="authType === 'bearer'">
          <div class="section__row">
            <span class="section__label">Token</span>
            <UiPassword
              :model-value="request.auth?.token ?? ''"
              placeholder="{{token}}"
              @update:model-value="updateAuth({ token: $event })"
            />
          </div>
        </template>

        <template v-else-if="authType === 'apiKey'">
          <div class="section__row">
            <span class="section__label">名称</span>
            <UiInput
              :model-value="request.auth?.name ?? ''"
              placeholder="X-API-Key"
              @update:model-value="updateAuth({ name: $event })"
            />
          </div>
          <div class="section__row">
            <span class="section__label">值</span>
            <UiPassword
              :model-value="request.auth?.value ?? ''"
              placeholder="{{apiKey}}"
              @update:model-value="updateAuth({ value: $event })"
            />
          </div>
          <div class="section__row">
            <span class="section__label">位置</span>
            <UiSelect
              :model-value="request.auth?.in ?? 'header'"
              :options="[
                { value: 'header', label: '请求头' },
                { value: 'query', label: '查询参数' },
              ]"
              @update:model-value="updateAuth({ in: $event as 'header' | 'query' })"
            />
          </div>
        </template>
      </section>

      <template v-else-if="request.protocol === 'http'">
        <section v-if="tab === 'request'" class="section">
          <div class="section__block">
            <span class="section__title">查询参数</span>
            <KeyValueEditor
              :model-value="request.query"
              @update:model-value="request.query = $event"
            />
          </div>
          <div class="section__block">
            <span class="section__title">请求头</span>
            <KeyValueEditor
              :model-value="request.headers"
              @update:model-value="request.headers = $event"
            />
          </div>
          <div class="section__block">
            <div class="section__head">
              <span class="section__title">请求体</span>
              <UiSelect :model-value="bodyType" :options="bodyOptions" @update:model-value="setBodyType" />
            </div>
            <div v-if="bodyType !== 'none'" class="section__editor">
              <MonacoEditor
                :path="`__apitest__/${request.id}.${bodyType === 'json' ? 'json' : 'txt'}`"
                :language="bodyType === 'json' ? 'json' : 'plaintext'"
                :model-value="request.body?.content ?? ''"
                scope="apitest"
                @update:model-value="setBodyContent"
              />
            </div>
          </div>
        </section>

        <section v-else class="section">
          <AssertionEditor :model-value="assertions" @update:model-value="setAssertions" />
        </section>
      </template>

      <section v-else class="section">
        <div class="section__block">
          <span class="section__title">请求头</span>
          <KeyValueEditor
            :model-value="request.headers"
            @update:model-value="request.headers = $event"
          />
        </div>
        <div class="section__block">
          <span class="section__title">查询参数</span>
          <KeyValueEditor
            :model-value="request.query"
            @update:model-value="request.query = $event"
          />
        </div>
        <div class="section__block">
          <div class="section__head">
            <span class="section__title">步骤</span>
            <label class="section__duration">
              时长
              <UiNumberInput
                :model-value="maxDuration"
                :min="1000"
                :step="1000"
                @update:model-value="request.max_duration = $event"
              />
              ms
            </label>
          </div>
          <div v-if="request.protocol === 'ws'" class="section__row section__row--wide">
            <span class="section__label">子协议</span>
            <UiInput v-model="request.subprotocol" placeholder="Sec-WebSocket-Protocol" />
          </div>
          <StepEditor
            :model-value="steps"
            :protocol="request.protocol"
            @update:model-value="setSteps"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.req {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
}

.req__bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
}

.req__name {
  width: 150px;
  height: 30px;
  box-sizing: border-box;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
}

.req__name:hover,
.req__name:focus {
  border-color: var(--accent);
  outline: none;
}

.req__url {
  flex: 1;
  min-width: 0;
}

.req__select {
  flex-shrink: 0;
}

.req__select--protocol {
  width: 112px;
}

.req__select--method {
  width: 96px;
}

.req__select :deep(.ui-select) {
  width: 100%;
  min-width: 0;
}

.req__tabs {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 0 8px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.req__tab {
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.req__tab:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.req__tab.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--border);
}

.req__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
}

.section {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.section__block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.section__title {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.section__row {
  display: grid;
  grid-template-columns: 72px minmax(0, 320px);
  gap: 10px;
  align-items: center;
}

.section__row--wide {
  grid-template-columns: 72px minmax(0, 1fr);
  margin-bottom: 8px;
}

.section__label {
  color: var(--text-muted);
  font-size: 12px;
}

.section__duration {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
}

.section__editor {
  height: 220px;
  min-height: 140px;
  border: 1px solid var(--border);
  border-radius: 4px;
  overflow: hidden;
}
</style>
