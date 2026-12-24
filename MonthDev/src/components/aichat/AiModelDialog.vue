<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, Cpu, Plus, SlidersHorizontal, Trash2, X } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import { getErrorMessage } from '../../api/client'
import { testAiModel, type AiModelConfig } from '../../api/aiChat'
import { collapseHeight } from '../../utils/collapse'
import { buildContextWindowOptions, isDeepSeekModel } from '../../utils/aiContext'
import { useAiChatStore } from '../../stores/aiChat'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{ visible: boolean; modelId?: string }>()
const emit = defineEmits<{ (e: 'update:visible', value: boolean): void }>()

const NEW_ID = '__new__'

const THINKING_OPTIONS = [
  { label: '默认', value: '' },
  { label: '开启思考', value: 'enabled' },
  { label: '关闭思考', value: 'disabled' },
]

const EFFORT_OPTIONS = [
  { label: '默认（high）', value: '' },
  { label: 'low · 低强度', value: 'low' },
  { label: 'medium · 中强度', value: 'medium' },
  { label: 'high · 标准推理', value: 'high' },
  { label: 'max · 最大推理', value: 'max' },
]

const store = useAiChatStore()
const toast = useToastStore()

const selectedId = ref(NEW_ID)
const name = ref('')
const baseUrl = ref('')
const model = ref('')
const apiKey = ref('')
const temperature = ref('')
const topP = ref('')
const maxTokens = ref('')
const contextWindow = ref('')
const compactRatio = ref('')
const compactTokens = ref('')
const thinking = ref('')
const reasoningEffort = ref('')
const showAdvanced = ref(false)
const saving = ref(false)
const testing = ref(false)
const removing = ref('')
/** 关闭前发现未保存的修改时的二次确认 */
const confirmClose = ref(false)
/** 表单上一次「已保存 / 刚读取」的快照，用来判断有没有未保存的修改 */
const snapshot = ref('')

const isNew = computed(() => selectedId.value === NEW_ID)
const current = computed(() => store.models.find((item) => item.id === selectedId.value) ?? null)
/** DeepSeek 模型改用预设档位选择上下文长度，其余模型仍可自由填写 */
const isDeepSeek = computed(() => isDeepSeekModel({ model: model.value, name: name.value }))
const contextWindowOptions = computed(() => buildContextWindowOptions(contextWindow.value))

function parseNumber(value: string): number | null {
  const text = value.trim()
  if (!text) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

function toTextOrEmpty(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value)
}

function fillForm(item: AiModelConfig | null) {
  name.value = item?.name ?? ''
  baseUrl.value = item?.base_url ?? ''
  model.value = item?.model ?? ''
  apiKey.value = ''
  temperature.value = toTextOrEmpty(item?.temperature)
  topP.value = toTextOrEmpty(item?.top_p)
  maxTokens.value = toTextOrEmpty(item?.max_tokens)
  contextWindow.value = toTextOrEmpty(item?.context_window)
  compactRatio.value =
    item?.compact_ratio !== null && item?.compact_ratio !== undefined
      ? String(Math.round(item.compact_ratio * 100))
      : ''
  compactTokens.value = toTextOrEmpty(item?.compact_tokens)
  thinking.value = item?.thinking ?? ''
  reasoningEffort.value = item?.reasoning_effort ?? ''
  showAdvanced.value = Boolean(
    item &&
      (item.temperature !== null ||
        item.top_p !== null ||
        item.max_tokens !== null ||
        item.context_window !== null ||
        item.compact_ratio !== null ||
        item.compact_tokens !== null ||
        item.thinking ||
        item.reasoning_effort),
  )
  snapshot.value = formState()
}

/** 表单当前内容的指纹，用于与快照对比判断是否有未保存的修改 */
function formState(): string {
  return JSON.stringify([
    name.value,
    baseUrl.value,
    model.value,
    apiKey.value,
    temperature.value,
    topP.value,
    maxTokens.value,
    contextWindow.value,
    compactRatio.value,
    compactTokens.value,
    thinking.value,
    reasoningEffort.value,
  ])
}

const dirty = computed(() => formState() !== snapshot.value)

function selectModel(id: string) {
  selectedId.value = id
  fillForm(store.models.find((item) => item.id === id) ?? null)
}

function startCreate() {
  selectedId.value = NEW_ID
  fillForm(null)
}

function close() {
  if (!guardClose()) return
  emit('update:visible', false)
}

/** 有未保存的修改时拦一下，让用户确认后再丢 */
function guardClose(): boolean {
  if (!dirty.value) return true
  confirmClose.value = true
  return false
}

function discardAndClose() {
  confirmClose.value = false
  emit('update:visible', false)
}

function advancedPayload() {
  const ratioPercent = parseNumber(compactRatio.value)
  const tokens = parseNumber(compactTokens.value)
  return {
    temperature: parseNumber(temperature.value),
    top_p: parseNumber(topP.value),
    max_tokens: parseNumber(maxTokens.value),
    context_window: parseNumber(contextWindow.value),
    compact_ratio: ratioPercent === null ? null : Number((ratioPercent / 100).toFixed(4)),
    compact_tokens: tokens === null ? null : Math.round(tokens),
    thinking: thinking.value as '' | 'enabled' | 'disabled',
    reasoning_effort: reasoningEffort.value as '' | 'low' | 'medium' | 'high' | 'max',
  }
}

async function testConnection() {
  if (testing.value) return
  if (!model.value.trim()) {
    toast.error('请填写模型 ID')
    return
  }
  testing.value = true
  try {
    const result = await testAiModel({
      base_url: baseUrl.value.trim(),
      model: model.value.trim(),
      api_key: apiKey.value.trim(),
      model_id: isNew.value ? '' : selectedId.value,
    })
    toast.success(`连接成功，耗时 ${result.latency_ms} ms`)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    testing.value = false
  }
}

async function submit() {
  if (saving.value) return
  if (!name.value.trim()) {
    toast.error('请填写模型名称')
    return
  }
  if (!model.value.trim()) {
    toast.error('请填写模型 ID')
    return
  }
  saving.value = true
  try {
    const base = {
      name: name.value.trim(),
      base_url: baseUrl.value.trim(),
      model: model.value.trim(),
      ...advancedPayload(),
    }
    if (isNew.value) {
      const created = await store.addModel({ ...base, api_key: apiKey.value.trim() })
      selectedId.value = created.id
      fillForm(created)
      toast.success('模型已接入')
    } else {
      const apiKeyInput = apiKey.value.trim()
      const updated = await store.editModel(selectedId.value, {
        ...base,
        ...(apiKeyInput ? { api_key: apiKeyInput } : {}),
      })
      fillForm(updated)
      toast.success('模型已保存')
    }
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    saving.value = false
  }
}

async function remove(id: string) {
  if (removing.value) return
  removing.value = id
  try {
    await store.removeModel(id)
    toast.success('模型已移除')
    if (selectedId.value === id) {
      const next = store.models[0] ?? null
      if (next) selectModel(next.id)
      else startCreate()
    }
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    removing.value = ''
  }
}

async function init() {
  try {
    await store.loadModels()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
  const preferred =
    store.models.find((item) => item.id === (props.modelId || store.selectedModelId)) ??
    store.models[0] ??
    null
  if (preferred) selectModel(preferred.id)
  else startCreate()
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) void init()
    else confirmClose.value = false
  },
)
</script>

<template>
  <UiDialog
    :visible="props.visible"
    title="模型设置"
    :icon="Cpu"
    :width="780"
    plain
    :before-close="guardClose"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="model-panel">
      <aside class="model-card model-card--list">
        <header class="model-card__head">
          <span class="model-card__title">
            <Cpu :size="14" />
            模型
          </span>
          <span class="model-card__count">{{ store.models.length }}</span>
        </header>

        <div class="model-list">
          <p v-if="!store.models.length" class="model-list__empty">还没有接入模型</p>
          <div
            v-for="item in store.models"
            :key="item.id"
            class="model-item"
            :class="{ 'is-active': selectedId === item.id }"
            role="button"
            tabindex="0"
            @click="selectModel(item.id)"
            @keydown.enter.prevent="selectModel(item.id)"
          >
            <span class="model-item__text">
              <span class="model-item__name">{{ item.name }}</span>
              <span class="model-item__sub">{{ item.model }}</span>
            </span>
            <button
              type="button"
              class="model-item__remove"
              title="移除该模型"
              :disabled="removing === item.id"
              @click.stop="remove(item.id)"
            >
              <Trash2 :size="13" />
            </button>
          </div>
        </div>

        <footer class="model-card__foot model-card__foot--list">
          <button type="button" class="model-add" @click="startCreate">
            <Plus :size="13" />
            新增模型
          </button>
        </footer>
      </aside>

      <section class="model-card model-card--form">
        <header class="model-card__head">
          <span class="model-card__title">
            {{ isNew ? '新增模型' : '编辑模型' }}
            <span v-if="!isNew && current" class="model-card__sub">{{ current.name }}</span>
          </span>
          <button type="button" class="model-close" title="关闭" @click="close">
            <X :size="14" />
          </button>
        </header>

        <div class="model-form">
          <label class="model-field">
            <span class="model-field__name">名称</span>
            <UiInput v-model="name" placeholder="例如 DeepSeek" />
          </label>
          <label class="model-field">
            <span class="model-field__name">Base URL</span>
            <UiInput v-model="baseUrl" placeholder="https://api.deepseek.com/v1" />
          </label>
          <label class="model-field">
            <span class="model-field__name">模型 ID</span>
            <UiInput v-model="model" placeholder="deepseek-chat" />
          </label>
          <label class="model-field">
            <span class="model-field__name">API Key</span>
            <UiInput
              v-model="apiKey"
              type="password"
              :placeholder="isNew ? 'sk-...' : '留空表示不修改'"
            />
          </label>

          <div class="model-advanced">
            <button
              type="button"
              class="model-advanced__toggle"
              :aria-expanded="showAdvanced"
              @click="showAdvanced = !showAdvanced"
            >
              <SlidersHorizontal :size="13" />
              高级选项
              <ChevronDown class="model-advanced__chevron" :class="{ 'is-open': showAdvanced }" :size="13" />
            </button>

            <Transition v-bind="collapseHeight">
            <div v-if="showAdvanced" class="model-advanced__body">
              <label class="model-field">
                <span class="model-field__name">温度</span>
                <UiInput v-model="temperature" placeholder="默认 0.2（范围 0 ~ 2）" />
              </label>
              <label class="model-field">
                <span class="model-field__name">top_p</span>
                <UiInput v-model="topP" placeholder="默认 1（范围 0 ~ 1）" />
              </label>
              <label class="model-field">
                <span class="model-field__name">最大输出</span>
                <UiInput v-model="maxTokens" placeholder="单次回复最大 token，如 8192" />
              </label>
              <label class="model-field">
                <span class="model-field__name">上下文长度</span>
                <UiSelect
                  v-if="isDeepSeek"
                  v-model="contextWindow"
                  :options="contextWindowOptions"
                />
                <UiInput v-else v-model="contextWindow" placeholder="模型上下文窗口，如 128000" />
              </label>
              <label class="model-field">
                <span class="model-field__name">压缩阈值比例</span>
                <UiInput v-model="compactRatio" placeholder="默认 75（占窗口百分比，30 ~ 95）" />
              </label>
              <label class="model-field">
                <span class="model-field__name">压缩阈值上限</span>
                <UiInput
                  v-model="compactTokens"
                  placeholder="绝对 token 数，如 100000；填写后优先于比例"
                />
              </label>
              <label class="model-field">
                <span class="model-field__name">思考模式</span>
                <UiSelect v-model="thinking" :options="THINKING_OPTIONS" />
              </label>
              <label class="model-field">
                <span class="model-field__name">推理强度</span>
                <UiSelect v-model="reasoningEffort" :options="EFFORT_OPTIONS" />
              </label>
              <p class="model-hint">
                已按 DeepSeek 对话接口适配：温度、top_p、最大输出、上下文长度、上下文压缩阈值、
                思考模式与推理强度；留空或选默认时使用服务端默认值。思考模式下温度不生效。
                DeepSeek 模型的上下文长度可选 200K / 500K / 1M，选“默认”时按 128K 推断。
              </p>
            </div>
            </Transition>
          </div>
        </div>

        <footer class="model-card__foot">
          <UiButton
            variant="secondary"
            size="sm"
            :loading="testing"
            :disabled="saving"
            @click="testConnection"
          >
            测试连接
          </UiButton>
          <div class="model-card__spacer" />
          <UiButton variant="ghost" size="sm" :disabled="saving" @click="close">取消</UiButton>
          <UiButton variant="primary" size="sm" :loading="saving" @click="submit">
            {{ isNew ? '接入' : '保存' }}
          </UiButton>
        </footer>
      </section>
    </div>
  </UiDialog>

  <UiConfirmDialog
    v-model:visible="confirmClose"
    title="放弃未保存的修改？"
    confirm-text="放弃并关闭"
    cancel-text="继续编辑"
    danger
    @confirm="discardAndClose"
  >
    模型设置里有还没保存的修改，关闭后会丢失。
  </UiConfirmDialog>
</template>

<style scoped>
.model-panel {
  display: flex;
  gap: 10px;
  width: 780px;
  max-width: calc(100vw - 32px);
  height: min(500px, calc(100vh - 64px));
  box-sizing: border-box;
}

.model-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  color: var(--text);
}

.model-card--list {
  flex-shrink: 0;
  width: 220px;
}

.model-card--form {
  flex: 1;
}

.model-card__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 42px;
  padding: 0 10px 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.model-card__title {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.model-card__sub {
  overflow: hidden;
  color: var(--text-subtle);
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-card__count {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 10px;
  line-height: 17px;
}

.model-add {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 1px dashed var(--border-strong);
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.model-add:hover {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-text);
}

.model-card__foot--list {
  border-top: 1px solid var(--border);
  background: var(--bg);
}

.model-close {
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
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.model-close:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.model-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  padding: 6px;
  overflow-y: auto;
}

.model-list__empty {
  margin: 16px 0;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.model-item {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 7px 6px 7px 9px;
  border-radius: 4px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.model-item:hover {
  background: var(--surface-hover);
}

.model-item.is-active {
  background: var(--accent-soft);
}

.model-item__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.model-item__name {
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-item__sub {
  overflow: hidden;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-item__remove {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  opacity: 0;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    opacity 150ms ease;
}

.model-item:hover .model-item__remove,
.model-item__remove:focus-visible {
  opacity: 1;
}

.model-item__remove:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.model-item__remove:disabled {
  opacity: 0.4;
  cursor: default;
}

.model-form {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  padding: 14px 14px 4px;
  overflow-y: auto;
}

.model-field {
  display: flex;
  align-items: center;
  gap: 10px;
}

.model-field__name {
  flex-shrink: 0;
  width: 76px;
  color: var(--text-muted);
  font-size: 12px;
}

.model-field :deep(.ui-input) {
  flex: 1;
  font-size: 13px;
}

.model-field :deep(.ui-select) {
  flex: 1;
  min-width: 0;
}

.model-field :deep(.ui-select__trigger) {
  height: 30px;
  font-size: 13px;
}

.model-advanced {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 2px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.model-advanced__toggle {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  gap: 5px;
  padding: 2px 4px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.model-advanced__toggle:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.model-advanced__chevron {
  transition: transform 150ms ease;
}

.model-advanced__chevron.is-open {
  transform: rotate(180deg);
}

.model-advanced__body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.model-hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.6;
}

.model-card__foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--border);
  background: var(--bg);
}

.model-card__spacer {
  flex: 1;
}

@media (max-width: 720px) {
  .model-panel {
    flex-direction: column;
    width: calc(100vw - 32px);
    height: auto;
    max-height: calc(100vh - 64px);
  }

  .model-card--list {
    width: auto;
    max-height: 200px;
  }

  .model-card--form {
    min-height: 360px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .model-add,
  .model-close,
  .model-item,
  .model-item__remove,
  .model-advanced__chevron {
    transition: none;
  }
}
</style>
