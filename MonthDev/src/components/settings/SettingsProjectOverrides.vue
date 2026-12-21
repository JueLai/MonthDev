<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RotateCcw, TriangleAlert } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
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
  kind: 'text' | 'number' | 'percent' | 'enum'
  placeholder?: string
  hint?: string
  options?: { label: string; value: string }[]
  /** 数值字段的合法区间（与服务端校验一致） */
  range?: { min: number; max: number; int?: boolean }
}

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
    kind: 'number',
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
/** 字段输入值：仅在 overriding 为真时有意义 */
const form = ref<Record<string, string>>({})
const overriding = ref<Record<string, boolean>>({})
const connectionId = ref('')
const connectionAlias = ref('')
const apiKeyInput = ref('')
const secretBusy = ref(false)

const fields = computed(() =>
  props.group === 'connection' ? CONNECTION_FIELDS : PARAM_FIELDS,
)

const connectionOptions = computed(() => [
  { label: '继承全局默认连接', value: '' },
  ...store.models
    .filter((item) => item.enabled !== false)
    .map((item) => ({ label: `${item.name}（${item.model}）`, value: item.id })),
])

/** 生效连接（可能是全局默认、也可能是项目绑定）的 id */
const effectiveConnectionId = computed(() => config.value?.connection_id ?? '')
const hasProjectSecret = computed(
  () => Boolean(config.value?.secrets?.[effectiveConnectionId.value]?.has_api_key),
)

function effectiveText(field: FieldDef): string {
  const value = config.value?.effective?.[field.key]
  if (value === null || value === undefined || value === '') return '未设置'
  if (field.kind === 'percent' && typeof value === 'number') {
    return `${Math.round(value * 100)}%`
  }
  return String(value)
}

function fillForm() {
  const overrides = config.value?.overrides
  const nextForm: Record<string, string> = {}
  const nextOverriding: Record<string, boolean> = {}
  for (const field of fields.value) {
    const raw = overrides?.connection?.[field.key]
    const present = overrides?.connection ? field.key in overrides.connection : false
    nextOverriding[field.key] = present
    if (!present) {
      nextForm[field.key] = ''
      continue
    }
    if (raw === null || raw === undefined) {
      nextForm[field.key] = ''
      continue
    }
    nextForm[field.key] =
      field.kind === 'percent' && typeof raw === 'number'
        ? String(Math.round(raw * 100))
        : String(raw)
  }
  form.value = nextForm
  overriding.value = nextOverriding
  connectionId.value = overrides?.connection_id ?? ''
  connectionAlias.value = overrides?.connection_alias ?? ''
  apiKeyInput.value = ''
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

function startOverride(field: FieldDef) {
  overriding.value[field.key] = true
  // 默认带入当前生效值，用户只需要改想改的那一项
  const value = config.value?.effective?.[field.key]
  if (field.kind === 'percent' && typeof value === 'number') {
    form.value[field.key] = String(Math.round(value * 100))
  } else {
    form.value[field.key] = value === null || value === undefined ? '' : String(value)
  }
}

function resetField(field: FieldDef) {
  overriding.value[field.key] = false
  form.value[field.key] = ''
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

function onConnectionChange(value: string | undefined): void {
  connectionId.value = value ?? ''
  // 顺便记下 provider 名称：agent.json 换机器时按名称兜底匹配
  const matched = store.models.find((item) => item.id === connectionId.value)
  connectionAlias.value = matched ? matched.name : ''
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
    <p class="project-overrides__hint">
      这里保存的是<strong>当前项目</strong>对全局配置的覆盖（<code>.monthdev/agent.json</code>，可随仓库共享）。
      未覆盖的字段继续跟随全局；API Key 保存在已 gitignore 的 <code>.monthdev/agent.local.json</code>。
    </p>

    <ul v-if="config?.warnings?.length" class="project-overrides__warnings">
      <li v-for="(warning, index) in config.warnings" :key="index">
        <TriangleAlert :size="13" />
        <span>{{ warning }}</span>
      </li>
    </ul>

    <div v-if="loading" class="project-overrides__state">加载项目配置…</div>

    <template v-else-if="config">
      <section v-if="group === 'connection'" class="project-overrides__block">
        <label class="field">
          <span class="field__label">基底连接</span>
          <UiSelect
            :model-value="connectionId"
            :options="connectionOptions"
            placeholder="继承全局默认连接"
            @update:model-value="onConnectionChange"
          />
          <span class="field__hint">
            当前生效：{{ config.connection_id ? config.connection_name || config.connection_id : '无（使用 .env 默认）' }}
          </span>
        </label>
      </section>

      <div class="project-overrides__list">
        <div v-for="field in fields" :key="field.key" class="pfield">
          <div class="pfield__head">
            <span class="pfield__label">{{ field.label }}</span>
            <span class="pfield__badge" :class="overriding[field.key] ? 'is-project' : 'is-global'">
              {{ overriding[field.key] ? '项目覆盖' : '继承全局' }}
            </span>
          </div>

          <div class="pfield__body">
            <UiSelect
              v-if="field.kind === 'enum'"
              v-model="form[field.key]"
              :options="field.options ?? []"
              :disabled="!overriding[field.key]"
            />
            <UiInput
              v-else
              v-model="form[field.key]"
              :placeholder="overriding[field.key] ? (field.placeholder ?? '留空 = 本项目不使用该字段') : `继承：${effectiveText(field)}`"
              :disabled="!overriding[field.key]"
            />
            <UiButton
              v-if="overriding[field.key]"
              variant="secondary"
              size="sm"
              :disabled="saving"
              @click="resetField(field)"
            >
              <RotateCcw :size="13" />
              恢复继承
            </UiButton>
            <UiButton
              v-else
              variant="secondary"
              size="sm"
              :disabled="saving"
              @click="startOverride(field)"
            >
              覆盖
            </UiButton>
          </div>
        </div>
      </div>

      <section v-if="group === 'connection'" class="project-overrides__block">
        <h3 class="project-overrides__subtitle">项目级 API Key</h3>
        <p class="project-overrides__note">
          针对当前生效连接
          <code>{{ config.connection_id || '（无）' }}</code>
          {{ hasProjectSecret ? '已配置项目专用 Key' : '未配置，沿用全局连接的 Key' }}。
        </p>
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
  color: var(--text);
}

.project-overrides__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.7;
}

.project-overrides__hint code,
.project-overrides__note code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-muted);
  font-size: 11px;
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

.project-overrides__note {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.project-overrides__list {
  display: flex;
  flex-direction: column;
  gap: 12px;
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
