<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RotateCcw, TriangleAlert } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiChipRadio from '../ui/UiChipRadio.vue'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import { getErrorMessage } from '../../api/client'
import {
  getProjectAgentConfig,
  saveProjectAgentConfig,
  saveProjectAgentSecret,
  type ProjectAgentConfig,
  type ProjectConnectionOverride,
} from '../../api/settings'
import { useAiChatStore } from '../../stores/aiChat'
import { useToastStore } from '../../stores/toast'

type FieldKey = keyof ProjectConnectionOverride

interface FieldDef {
  key: FieldKey
  label: string
  kind: 'text' | 'number' | 'percent' | 'enum' | 'context'
  placeholder?: string
  hint?: string
  options?: { label: string; value: string }[]
  /** 数值字段的合法区间（与服务端校验一致） */
  range?: { min: number; max: number; int?: boolean }
}

/** 上下文长度档位：圆角矩形单选，最后一项为自定义输入 */
const CONTEXT_PRESETS = [
  { label: '128K', value: '128000' },
  { label: '256K', value: '256000' },
  { label: '600K', value: '600000' },
  { label: '1M', value: '1000000' },
]
const CUSTOM_CONTEXT = '__custom__'
const CONTEXT_OPTIONS = [...CONTEXT_PRESETS, { label: '自定义', value: CUSTOM_CONTEXT }]

const THINKING_OPTIONS = [
  { label: '默认（跟随模型提供商）', value: '' },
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

const CONNECTION_FIELDS: FieldDef[] = [
  { key: 'model', label: '模型 ID', kind: 'text', placeholder: '例如 glm-4.6' },
  { key: 'base_url', label: 'Base URL', kind: 'text', placeholder: '例如 https://api.example.com/v1' },
]

const PARAM_FIELDS: FieldDef[] = [
  {
    key: 'context_window',
    label: '上下文长度（tokens）',
    kind: 'context',
    range: { min: 1000, max: 2_000_000, int: true },
  },
  {
    key: 'compact_ratio',
    label: '压缩触发比例（%）',
    kind: 'percent',
    range: { min: 30, max: 95 },
  },
  {
    key: 'compact_tokens',
    label: '压缩阈值（tokens）',
    kind: 'number',
    range: { min: 1000, max: 2_000_000, int: true },
  },
  { key: 'temperature', label: '温度', kind: 'number', range: { min: 0, max: 2 } },
  { key: 'top_p', label: 'top_p', kind: 'number', range: { min: 0, max: 1 } },
  {
    key: 'max_tokens',
    label: '最大输出 token',
    kind: 'number',
    range: { min: 1, max: 200_000, int: true },
  },
  { key: 'thinking', label: '思考模式', kind: 'enum', options: THINKING_OPTIONS },
  { key: 'reasoning_effort', label: '思考强度', kind: 'enum', options: EFFORT_OPTIONS },
]

const props = defineProps<{ projectId: string; group: 'connection' | 'params' }>()

const store = useAiChatStore()
const toast = useToastStore()

const loading = ref(false)
const saving = ref(false)
const config = ref<ProjectAgentConfig | null>(null)
/** 字段输入值：默认为当前生效值，可直接编辑；改动即视为项目覆盖 */
const form = ref<Record<string, string>>({})
const connectionId = ref('')
const connectionAlias = ref('')
const apiKeyInput = ref('')
const secretBusy = ref(false)
/** 上下文长度的当前选中档位：档位值或 __custom__ */
const contextChoice = ref('')
/** 自定义档位下输入框里的文本 */
const customContext = ref('')

const fields = computed(() =>
  props.group === 'connection' ? CONNECTION_FIELDS : PARAM_FIELDS,
)

/** 生效连接（可能是全局默认、也可能是项目绑定）的 id */
const effectiveConnectionId = computed(() => config.value?.connection_id ?? '')
/** 生效的全局连接：用来取「继承全局」时各字段的值 */
const boundConnection = computed(
  () => store.models.find((item) => item.id === effectiveConnectionId.value) ?? null,
)
const hasProjectSecret = computed(
  () => Boolean(config.value?.secrets?.[effectiveConnectionId.value]?.has_api_key),
)

function effectiveText(field: FieldDef): string {
  const effective = config.value?.effective
  if (!effective) return ''
  // 上下文长度：取解析后的生效窗口（全局未显式配时是推断值），直接当作参数值
  if (field.key === 'context_window') {
    const window = effective.effective_context_window ?? effective.context_window
    return window === null || window === undefined || window === '' ? '' : String(window)
  }
  const value = effective[field.key]
  if (value === null || value === undefined || value === '') return '未设置'
  if (field.kind === 'percent' && typeof value === 'number') {
    return `${Math.round(value * 100)}%`
  }
  return String(value)
}

/** 全局连接上该字段的值（转成输入框文本）；拿不到连接信息时返回 null */
function connectionText(field: FieldDef): string | null {
  const connection = boundConnection.value as unknown as Record<string, unknown> | null
  if (!connection) return null
  const raw = connection[field.key]
  if (raw === null || raw === undefined || raw === '') return ''
  if (field.kind === 'percent' && typeof raw === 'number') return String(Math.round(raw * 100))
  return String(raw)
}

/** 各字段「继承全局」时的值：输入框清空即回到这里 */
const inherited = computed<Record<string, string>>(() => {
  const result: Record<string, string> = {}
  for (const field of fields.value) {
    const fromConnection = connectionText(field) ?? ''
    // 全局连接上没填的字段，用生效值当继承值（例如上下文长度按模型族推断出来的窗口）
    result[field.key] = fromConnection || effectiveText(field)
  }
  return result
})

/** 字段值是否与继承值不同：不同即视为项目覆盖 */
const overriding = computed<Record<string, boolean>>(() => {
  const result: Record<string, boolean> = {}
  for (const field of fields.value) {
    result[field.key] =
      (form.value[field.key] ?? '').trim() !== (inherited.value[field.key] ?? '').trim()
  }
  return result
})

function fillForm() {
  const nextForm: Record<string, string> = {}
  for (const field of fields.value) {
    if (field.key === 'context_window') {
      nextForm[field.key] = effectiveText(field)
      continue
    }
    const value = config.value?.effective?.[field.key]
    if (value === null || value === undefined || value === '') {
      nextForm[field.key] = ''
      continue
    }
    nextForm[field.key] =
      field.kind === 'percent' && typeof value === 'number'
        ? String(Math.round(value * 100))
        : String(value)
  }
  form.value = nextForm
  syncContextChoice()
  connectionId.value = config.value?.overrides?.connection_id ?? ''
  connectionAlias.value = config.value?.overrides?.connection_alias ?? ''
  apiKeyInput.value = ''
}

/** 根据当前上下文长度值同步档位选择与自定义输入框 */
function syncContextChoice() {
  const value = (form.value.context_window ?? '').trim()
  const preset = CONTEXT_PRESETS.find((item) => item.value === value)
  contextChoice.value = preset ? preset.value : CUSTOM_CONTEXT
  customContext.value = value
}

/** 点选档位：选预设直接写入值；选自定义不改值，只展开输入框 */
function onContextChoiceChange(choice: string | undefined) {
  const next = choice ?? ''
  contextChoice.value = next
  if (next === CUSTOM_CONTEXT) return
  form.value.context_window = next
}

/** 自定义输入框：实时写回字段值 */
function setCustomContext(value: string | undefined) {
  const next = value ?? ''
  customContext.value = next
  form.value.context_window = next
}

async function load() {
  loading.value = true
  try {
    config.value = await getProjectAgentConfig(props.projectId)
    fillForm()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    loading.value = false
  }
}

/** 重置该字段：输入框回到全局继承值（保存后不再写覆盖） */
function resetField(field: FieldDef) {
  form.value[field.key] = inherited.value[field.key] ?? ''
  if (field.kind === 'context') syncContextChoice()
}

function buildValue(field: FieldDef): { ok: true; value: number | string | null } | { ok: false } {
  const text = (form.value[field.key] ?? '').trim()
  // 覆盖但留空 = 显式清空（本项目不用这个字段）
  if (!text) return { ok: true, value: null }
  if (field.kind === 'text' || field.kind === 'enum') return { ok: true, value: text }
  const parsed = Number(text)
  if (!Number.isFinite(parsed)) {
    toast.error(`${field.label} 需为数字`)
    return { ok: false }
  }
  const range = field.range
  if (field.kind === 'percent') {
    if (range && (parsed < range.min || parsed > range.max)) {
      toast.error(`${field.label} 需在 ${range.min} ~ ${range.max} 之间`)
      return { ok: false }
    }
    return { ok: true, value: Number((parsed / 100).toFixed(4)) }
  }
  if (range?.int && !Number.isInteger(parsed)) {
    toast.error(`${field.label} 需为整数`)
    return { ok: false }
  }
  if (range && (parsed < range.min || parsed > range.max)) {
    toast.error(`${field.label} 需在 ${range.min} ~ ${range.max} 之间`)
    return { ok: false }
  }
  return { ok: true, value: parsed }
}

async function save() {
  if (saving.value) return
  // 以磁盘上的现有覆盖为基底，只改当前分组负责的字段，避免覆盖另一个分组已保存的覆盖
  const next: Record<string, number | string | null> = {
    ...((config.value?.overrides.connection ?? {}) as Record<string, number | string | null>),
  }
  for (const field of fields.value) {
    if (!overriding.value[field.key]) {
      delete next[field.key]
      continue
    }
    const built = buildValue(field)
    if (!built.ok) return
    next[field.key] = built.value
  }
  saving.value = true
  try {
    config.value = await saveProjectAgentConfig(props.projectId, {
      connection_id: connectionId.value,
      connection_alias: connectionAlias.value,
      connection: next as ProjectConnectionOverride,
    })
    fillForm()
    toast.success('项目配置已保存')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    saving.value = false
  }
}

async function submitSecret(clear = false) {
  if (secretBusy.value) return
  const target = effectiveConnectionId.value
  if (!target) {
    toast.error('请先绑定连接，再设置项目级 API Key')
    return
  }
  secretBusy.value = true
  try {
    config.value = await saveProjectAgentSecret(props.projectId, {
      connection_id: target,
      api_key: clear ? '' : apiKeyInput.value.trim(),
    })
    apiKeyInput.value = ''
    fillForm()
    toast.success(clear ? '已清除项目级 API Key' : '项目级 API Key 已保存')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    secretBusy.value = false
  }
}

watch(() => props.projectId, load)
watch(fields, fillForm)

onMounted(async () => {
  if (!store.models.length) {
    try {
      await store.loadModels()
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  await load()
})
</script>

<template>
  <div class="project-overrides">
    <ul v-if="config?.warnings?.length" class="project-overrides__warnings">
      <li v-for="(warning, index) in config.warnings" :key="index">
        <TriangleAlert :size="13" />
        <span>{{ warning }}</span>
      </li>
    </ul>

    <div v-if="loading" class="project-overrides__state">加载项目配置…</div>

    <template v-else-if="config">
      <!-- 模型参数多为数字 / 下拉，不占整行宽度：两列排布；连接配置（长 URL）仍占整行 -->
      <div class="project-overrides__list" :class="{ 'is-grid': group === 'params' }">
        <div
          v-for="field in fields"
          :key="field.key"
          class="pfield"
          :class="{ 'pfield--wide': field.kind === 'context' }"
        >
          <div class="pfield__head">
            <span class="pfield__label">{{ field.label }}</span>
            <!-- 参数页不显示「继承/覆盖」徽标：全局值已经直接写进参数里了 -->
            <span
              v-if="group !== 'params'"
              class="pfield__badge"
              :class="overriding[field.key] ? 'is-project' : 'is-global'"
            >
              {{ overriding[field.key] ? '项目覆盖' : '继承全局' }}
            </span>
          </div>

          <div class="pfield__body">
            <template v-if="field.kind === 'context'">
              <UiChipRadio
                :model-value="contextChoice"
                :options="CONTEXT_OPTIONS"
                @update:model-value="onContextChoiceChange"
              />
              <UiInput
                v-if="contextChoice === CUSTOM_CONTEXT"
                class="pfield__custom-context"
                :model-value="customContext"
                placeholder="输入 token 数，如 512000"
                @update:model-value="setCustomContext"
              />
            </template>
            <UiSelect
              v-else-if="field.kind === 'enum'"
              v-model="form[field.key]"
              :options="field.options ?? []"
            />
            <UiInput
              v-else
              v-model="form[field.key]"
              :placeholder="field.placeholder ?? '留空 = 本项目不使用该字段'"
            />
            <UiButton
              variant="secondary"
              size="sm"
              title="重置为继承全局"
              :disabled="saving"
              @click="resetField(field)"
            >
              <RotateCcw :size="13" />
              <span class="pfield__reset-label">重置</span>
            </UiButton>
          </div>
        </div>
      </div>

      <section v-if="group === 'connection'" class="project-overrides__block">
        <h3 class="project-overrides__subtitle">API Key</h3>
        <div class="project-overrides__secret">
          <UiInput
            v-model="apiKeyInput"
            type="password"
            :disabled="!effectiveConnectionId || secretBusy"
            :placeholder="hasProjectSecret ? '已保存，留空不修改' : '仅本项目使用的 API Key'"
          />
          <UiButton
            variant="primary"
            size="sm"
            :loading="secretBusy"
            :disabled="!effectiveConnectionId || !apiKeyInput.trim()"
            @click="submitSecret(false)"
          >
            保存 Key
          </UiButton>
          <UiButton
            v-if="hasProjectSecret"
            variant="secondary"
            size="sm"
            :disabled="secretBusy"
            @click="submitSecret(true)"
          >
            清除
          </UiButton>
        </div>
      </section>

      <footer class="project-overrides__footer">
        <UiButton variant="primary" size="sm" :loading="saving" @click="save">保存项目覆盖</UiButton>
      </footer>
    </template>
  </div>
</template>

<style scoped>
.project-overrides {
  display: flex;
  flex-direction: column;
  gap: 14px;
  /* 占满右侧卡片可视高度，让底部「保存项目覆盖」贴到右下角 */
  min-height: 100%;
  box-sizing: border-box;
  color: var(--text);
}

.project-overrides__warnings {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--warning-border, var(--border));
  border-radius: 6px;
  background: var(--warning-bg, var(--surface-muted));
  color: var(--warning-text, var(--text));
  font-size: 12px;
  list-style: none;
}

.project-overrides__warnings li {
  display: flex;
  gap: 6px;
  align-items: flex-start;
  line-height: 1.6;
}

.project-overrides__state {
  padding: 24px 0;
  color: var(--text-subtle);
  font-size: 13px;
  text-align: center;
}

.project-overrides__block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.project-overrides__subtitle {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.project-overrides__list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 参数页：短字段两列排布，不再每个占整行 */
.project-overrides__list.is-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px 16px;
}

.pfield {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
}

.pfield:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

/* 网格里的字段用间距分隔，不要分隔线 */
.is-grid .pfield {
  padding-bottom: 0;
  border-bottom: none;
}

/* 窄列下标签过长时省略，不把徽标挤下去 */
.is-grid .pfield__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 网格里重置按钮只留图标，把宽度留给输入框 */
.is-grid .pfield__reset-label {
  display: none;
}

.pfield__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pfield__label {
  font-size: 13px;
}

.pfield__badge {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.6;
}

.pfield__badge.is-global {
  background: var(--surface-muted);
  color: var(--text-subtle);
}

.pfield__badge.is-project {
  background: var(--accent-soft, var(--surface-muted));
  color: var(--accent-text);
}

.pfield__body {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pfield__body > :first-child {
  flex: 1;
  min-width: 0;
}

/* 上下文长度：档位单选横跨整行 */
.is-grid .pfield--wide {
  grid-column: 1 / -1;
}

.pfield--wide .pfield__body {
  flex-wrap: wrap;
}

.pfield--wide .pfield__body > :first-child {
  flex: 0 0 auto;
}

.pfield__custom-context {
  flex: 0 0 180px;
}

.project-overrides__secret {
  display: flex;
  align-items: center;
  gap: 8px;
}

.project-overrides__secret > :first-child {
  flex: 1;
  min-width: 0;
}

.project-overrides__footer {
  display: flex;
  justify-content: flex-end;
  margin-top: auto;
  padding-top: 4px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field__label {
  color: var(--text-muted);
  font-size: 12px;
}

.field__hint {
  color: var(--text-subtle);
  font-size: 11px;
}
</style>
