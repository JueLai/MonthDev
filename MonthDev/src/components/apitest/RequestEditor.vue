<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Save, X } from 'lucide-vue-next'
import {
  newExample,
  type ApiCollection,
  type ApiExample,
  type ApiRequest,
  type Assertion,
  type AuthConfig,
  type AuthType,
  type BodyConfig,
  type Protocol,
  type Step,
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
import ExampleDialog from './ExampleDialog.vue'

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

// ---------------------------------------------------------------- 测试样例

/** 请求体样例列表：挂在当前请求上，存在集合 JSON 里 */
const examples = computed<ApiExample[]>(() => props.request.examples ?? [])
const exampleDialog = ref(false)
const bodyContent = computed(() => props.request.body?.content ?? '')

/** 样例类型只能是 json / raw：当前是“无”时按 json 存 */
const exampleType = computed<'json' | 'raw'>(() => (bodyType.value === 'raw' ? 'raw' : 'json'))

/** 当前请求体与哪个样例完全一致（内容改过就不再亮） */
function isExampleActive(example: ApiExample): boolean {
  return example.type === exampleType.value && example.content === bodyContent.value
}

/** 套用样例：类型与内容一起换回当前请求体 */
function applyExample(example: ApiExample) {
  props.request.body = { type: example.type, content: example.content }
}

/** 默认名称：样例 1、样例 2…避开已有的名字 */
const defaultExampleName = computed(() => {
  const taken = new Set(examples.value.map((item) => item.name))
  let index = examples.value.length + 1
  while (taken.has(`样例 ${index}`)) index += 1
  return `样例 ${index}`
})

/** 同名样例直接覆盖，否则追加一份新的 */
function saveExample(name: string) {
  const next = [...examples.value]
  const index = next.findIndex((item) => item.name === name)
  const example = newExample(name, exampleType.value, bodyContent.value)
  if (index >= 0) next[index] = { ...example, id: next[index].id }
  else next.push(example)
  props.request.examples = next
  exampleDialog.value = false
}

function removeExample(example: ApiExample) {
  props.request.examples = examples.value.filter((item) => item.id !== example.id)
}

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
    <header class="req__head">
      <div class="req__line">
        <input v-model="request.name" class="req__name" type="text" placeholder="请求名称" />
      </div>
      <div class="req__line">
        <div class="req__select req__select--protocol">
          <UiSelect
            menu-class="apitest-menu"
            :model-value="request.protocol"
            :options="protocolOptions"
            @update:model-value="setProtocol"
          />
        </div>
        <div v-if="request.protocol === 'http'" class="req__select req__select--method">
          <UiSelect
            menu-class="apitest-menu"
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
      </div>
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
          <UiSelect menu-class="apitest-menu" :model-value="authType" :options="authOptions" @update:model-value="setAuthType" />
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
            <UiSelect menu-class="apitest-menu"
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
        <section v-if="tab === 'request'" class="section section--fill">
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
          <div class="section__block section__block--grow">
            <div class="section__head">
              <span class="section__title">请求体</span>
              <div class="section__tools">
                <button
                  type="button"
                  class="section__action"
                  :disabled="bodyType === 'none'"
                  title="把当前请求体存成样例"
                  @click="exampleDialog = true"
                >
                  <Save :size="12" />
                  保存为样例
                </button>
                <UiSelect
                  menu-class="apitest-menu"
                  :model-value="bodyType"
                  :options="bodyOptions"
                  @update:model-value="setBodyType"
                />
              </div>
            </div>
            <div v-if="examples.length" class="examples">
              <button
                v-for="example in examples"
                :key="example.id"
                type="button"
                class="examples__item"
                :class="{ 'is-active': isExampleActive(example) }"
                :title="`套用样例「${example.name}」`"
                @click="applyExample(example)"
              >
                <span class="examples__name">{{ example.name }}</span>
                <span
                  class="examples__del"
                  role="button"
                  title="删除样例"
                  aria-label="删除样例"
                  @click.stop="removeExample(example)"
                >
                  <X :size="11" />
                </span>
              </button>
            </div>
            <div class="section__editor">
              <MonacoEditor
                :path="`__apitest__/${request.id}.${bodyType === 'json' ? 'json' : 'txt'}`"
                :language="bodyType === 'json' ? 'json' : 'plaintext'"
                :model-value="request.body?.content ?? ''"
                scope="apitest"
                @update:model-value="setBodyContent"
              />
              <p v-if="bodyType === 'none'" class="section__note">
                请求体类型为「无」，内容不会随请求发送
              </p>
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

    <ExampleDialog
      v-model:visible="exampleDialog"
      :initial="defaultExampleName"
      :existing="examples.map((item) => item.name)"
      :body-type="exampleType === 'raw' ? '文本' : 'JSON'"
      :body-size="bodyContent.length"
      @save="saveExample"
    />
  </div>
</template>

<style scoped>
.req {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.req__head {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
}

.req__line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.req__name {
  flex: 1;
  min-width: 0;
  height: 30px;
  box-sizing: border-box;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
}

.req__name:hover {
  background: var(--surface-hover);
}

.req__name:focus {
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--accent-soft);
  outline: none;
}

.req__url {
  flex: 1;
  min-width: 0;
}

.req__url :deep(.ui-input) {
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.req__select {
  flex-shrink: 0;
}

.req__select--protocol {
  width: 104px;
}

.req__select--method {
  width: 104px;
}

.req__select :deep(.ui-select) {
  width: 100%;
  min-width: 0;
}

/* 标签页：Notion 式的下划线指示，不用胶囊底色 */
.req__tabs {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  height: 36px;
  padding: 0 14px;
  border-bottom: 1px solid var(--border);
}

.req__tab {
  position: relative;
  height: 36px;
  padding: 0 8px;
  border: none;
  background: transparent;
  color: var(--text-subtle);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: color 120ms ease;
}

.req__tab:hover {
  color: var(--text);
}

.req__tab.is-active {
  color: var(--text);
  font-weight: 500;
}

.req__tab.is-active::after {
  content: '';
  position: absolute;
  right: 6px;
  bottom: 0;
  left: 6px;
  height: 2px;
  background: var(--text);
}

.req__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 16px 20px 18px;
  overflow-y: auto;
}

.section {
  display: flex;
  flex-direction: column;
  gap: 18px;
  /* 不限宽：对话面板收起后编辑区跟着铺满，不留右侧空白 */
  width: 100%;
}

/* 请求 tab：内容不足时铺满剩余高度，编辑器跟着长高 */
.section--fill {
  flex: 1 0 auto;
}

.section__block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 请求体区块：吃掉剩余高度 */
.section__block--grow {
  flex: 1;
  min-height: 0;
}

.section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.section__tools {
  display: flex;
  align-items: center;
  gap: 6px;
}

.section__tools :deep(.ui-select) {
  width: 104px;
}

.section__action {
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
  font-size: 12px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.section__action:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.section__action:disabled {
  opacity: 0.4;
  cursor: default;
}

.section__title {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.section__row {
  display: grid;
  grid-template-columns: 84px minmax(0, 320px);
  gap: 12px;
  align-items: center;
}

.section__row--wide {
  grid-template-columns: 84px minmax(0, 1fr);
  margin-bottom: 8px;
}

.section__label {
  color: var(--text-muted);
  font-size: 12.5px;
}

.section__duration {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--text-muted);
  font-size: 12.5px;
}

.section__duration :deep(.ui-number) {
  width: 110px;
}

.section__duration :deep(.ui-select) {
  width: 120px;
  min-width: 0;
}

/* 测试样例：请求体上方的一行胶囊，点一下套用，× 删除 */
.examples {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.examples__item {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 24px;
  padding: 0 4px 0 9px;
  border: none;
  border-radius: 4px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.examples__item:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.examples__item.is-active {
  background: var(--accent-soft);
  color: var(--accent-text);
  font-weight: 500;
}

.examples__name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.examples__del {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 3px;
  color: var(--text-subtle);
  opacity: 0;
  transition: opacity 120ms ease;
}

.examples__item:hover .examples__del,
.examples__item:focus-within .examples__del,
.examples__item.is-active .examples__del {
  opacity: 1;
}

.examples__del:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

/* 编辑器容器：需要描边就保持直角，不再叠加圆角 */
.section__editor {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 180px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 0;
}

/* 类型为「无」时的提示，压在编辑器下方，不挡编辑区 */
.section__note {
  position: absolute;
  right: 0;
  bottom: 10px;
  left: 0;
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
  pointer-events: none;
}
</style>
