<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RotateCcw } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import { getErrorMessage } from '../../api/client'
import { buildContextWindowOptions, isDeepSeekModel } from '../../utils/aiContext'
import type { AiReasoningEffort, AiThinkingMode } from '../../api/aiChat'
import { useAiChatStore } from '../../stores/aiChat'
import { useToastStore } from '../../stores/toast'

const store = useAiChatStore()
const toast = useToastStore()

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

const modelId = computed({
  get: () => store.selectedModelId,
  set: (value: string) => store.selectModel(value),
})

const modelOptions = computed(() =>
  store.models.map((item) => ({
    label: `${item.name}（${item.model}）${item.enabled === false ? ' · 已停用' : ''}`,
    value: item.id,
  })),
)
const current = computed(
  () => store.models.find((item) => item.id === store.selectedModelId) ?? null,
)

const thinking = ref('')
const effort = ref('')
const contextWindow = ref('')
const compactRatio = ref('')
const compactTokens = ref('')
const loading = ref(false)
const saving = ref(false)
const resetting = ref(false)

/** DeepSeek 模型改用预设档位选择上下文长度，其余模型仍可自由填写 */
const isDeepSeek = computed(() =>
  isDeepSeekModel({ model: current.value?.model, name: current.value?.name }),
)
const contextWindowOptions = computed(() => buildContextWindowOptions(contextWindow.value))

function numberText(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : String(value)
}

function fillForm() {
  const model = current.value
  thinking.value = model?.thinking ?? ''
  effort.value = model?.reasoning_effort ?? ''
  contextWindow.value = numberText(model?.context_window)
  compactRatio.value =
    model?.compact_ratio !== null && model?.compact_ratio !== undefined
      ? String(Math.round(model.compact_ratio * 100))
      : ''
  compactTokens.value = numberText(model?.compact_tokens)
}

function toNumber(raw: string): number | null | 'invalid' {
  const text = raw.trim()
  if (!text) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : 'invalid'
}

async function submit() {
  const model = current.value
  if (!model || saving.value) return

  const window = toNumber(contextWindow.value)
  if (window === 'invalid' || (window !== null && (!Number.isInteger(window) || window < 1000 || window > 2_000_000))) {
    toast.error('上下文长度需为 1000 ~ 2000000 的整数')
    return
  }
  const ratio = toNumber(compactRatio.value)
  if (ratio === 'invalid' || (ratio !== null && (ratio < 30 || ratio > 95))) {
    toast.error('压缩触发比例需在 30 ~ 95 之间')
    return
  }
  const tokens = toNumber(compactTokens.value)
  if (
    tokens === 'invalid' ||
    (tokens !== null && (!Number.isInteger(tokens) || tokens < 1000 || tokens > 2_000_000))
  ) {
    toast.error('压缩阈值需为 1000 ~ 2000000 的整数')
    return
  }

  saving.value = true
  try {
    await store.editModel(model.id, {
      thinking: thinking.value as AiThinkingMode,
      reasoning_effort: effort.value as AiReasoningEffort,
      context_window: window,
      compact_ratio: ratio === null ? null : Number((ratio / 100).toFixed(4)),
      compact_tokens: tokens,
    })
    toast.success('模型参数已保存')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    saving.value = false
  }
}

async function resetDefaults() {
  const model = current.value
  if (!model || resetting.value) return
  resetting.value = true
  try {
    await store.editModel(model.id, {
      thinking: '',
      reasoning_effort: '',
      context_window: null,
      compact_ratio: null,
      compact_tokens: null,
    })
    toast.success('已恢复默认参数')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    resetting.value = false
  }
}

watch(current, fillForm, { immediate: true })

onMounted(async () => {
  if (store.models.length) return
  loading.value = true
  try {
    await store.loadModels()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="model-params">
    <div class="model-params__head">
      <div class="model-params__select">
        <span class="field__label">模型</span>
        <UiSelect v-model="modelId" :options="modelOptions" placeholder="选择模型" />
      </div>
      <UiButton
        v-if="current"
        variant="secondary"
        size="sm"
        :loading="resetting"
        :disabled="saving"
        @click="resetDefaults"
      >
        <RotateCcw :size="13" />
        恢复默认参数
      </UiButton>
    </div>

    <p class="model-params__hint">
      思考强度、上下文长度属于模型级参数，保存后对所有使用该模型的对话生效。
      <template v-if="isDeepSeek">DeepSeek 模型上下文长度可选 200K / 500K / 1M，选“默认”按 128K 推断。</template>
    </p>

    <div v-if="loading" class="model-params__state">加载模型配置…</div>
    <div v-else-if="store.models.length === 0" class="model-params__state">
      还没有接入连接，请先在「连接与密钥」中接入。
    </div>
    <template v-else-if="current">
      <div class="model-params__grid">
        <label class="field">
          <span class="field__label">思考模式</span>
          <UiSelect v-model="thinking" :options="THINKING_OPTIONS" />
        </label>
        <label class="field">
          <span class="field__label">思考强度</span>
          <UiSelect v-model="effort" :options="EFFORT_OPTIONS" />
        </label>
        <label class="field">
          <span class="field__label">上下文长度（tokens）</span>
          <UiSelect
            v-if="isDeepSeek"
            v-model="contextWindow"
            :options="contextWindowOptions"
          />
          <UiInput v-else v-model="contextWindow" placeholder="留空使用默认，例如 128000" />
        </label>
        <label class="field">
          <span class="field__label">自动压缩触发比例（%）</span>
          <UiInput v-model="compactRatio" placeholder="留空使用默认，30 ~ 95" />
        </label>
        <label class="field">
          <span class="field__label">压缩阈值上限（tokens）</span>
          <UiInput v-model="compactTokens" placeholder="留空按比例计算" />
        </label>
      </div>
      <p class="model-params__meta">
        当前生效上下文窗口：
        {{
          current.effective_context_window
            ? `${current.effective_context_window.toLocaleString()} tokens`
            : '按服务端默认'
        }}
      </p>
      <div class="model-params__actions">
        <UiButton variant="primary" size="sm" :loading="saving" :disabled="resetting" @click="submit">
          保存参数
        </UiButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.model-params {
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--text);
}

.model-params__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
}

.model-params__select {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 220px;
}

.model-params__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.model-params__state {
  padding: 24px 12px;
  border: 1px dashed var(--border);
  border-radius: 6px;
  color: var(--text-subtle);
  font-size: 13px;
  text-align: center;
}

.model-params__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}

.model-params__meta {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
}

.model-params__actions {
  display: flex;
  justify-content: flex-end;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field__label {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
