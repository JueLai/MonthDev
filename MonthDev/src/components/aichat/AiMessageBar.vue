<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  Check,
  Copy,
  Gauge,
  LoaderCircle,
  RotateCcw,
  Scissors,
  Split,
} from 'lucide-vue-next'
import { useToastStore } from '../../stores/toast'
import type { AiChatContextTotals, AiChatMessage } from '../../stores/aiChat'
import type { AiModelConfig } from '../../api/aiChat'
import { calculateDeepSeekCost } from '../../utils/aiPricing'

const props = defineProps<{
  message: AiChatMessage
  model: AiModelConfig | null
  busy: boolean
  /** 是否正在压缩上下文 */
  compacting?: boolean
  /** 是否显示重试按钮：只有最后一轮回答可以重试（会截断其后的对话） */
  canRetry?: boolean
  /** 整个对话累计的上下文统计（截至该条消息） */
  totals?: AiChatContextTotals
}>()

const emit = defineEmits<{
  (e: 'retry'): void
  (e: 'fork'): void
  (e: 'compact'): void
}>()

const toast = useToastStore()

/** 取最终汇报文本（最后一个工具/思考块之后的连续文本）用于复制 */
const answerText = computed(() => {
  const blocks = props.message.blocks
  const hasTool = blocks.some((block) => block.type === 'tool')
  let cut = 0
  if (hasTool) {
    cut = blocks.length
    while (cut > 0 && blocks[cut - 1]?.type === 'text') cut -= 1
  }
  return blocks
    .slice(cut)
    .filter((block): block is Extract<AiChatMessage['blocks'][number], { type: 'text' }> =>
      block.type === 'text',
    )
    .map((block) => block.text)
    .join('\n\n')
    .trim()
})

/** 全部文本块的内容：本轮被中断、没有最终汇报时用它兜底，保证复制始终可用 */
const allText = computed(() =>
  props.message.blocks
    .filter((block): block is Extract<AiChatMessage['blocks'][number], { type: 'text' }> =>
      block.type === 'text',
    )
    .map((block) => block.text)
    .join('\n\n')
    .trim(),
)

/** 复制的文本：优先取最终汇报，没有汇报时退回本轮所有文本 */
const copyText = computed(() => answerText.value || allText.value)

const copied = ref(false)
let copiedTimer: number | undefined

async function copyAnswer() {
  const text = copyText.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
  copied.value = true
  toast.success('已复制这次对话')
  if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
  copiedTimer = window.setTimeout(() => {
    copied.value = false
  }, 1500)
}

onBeforeUnmount(() => {
  if (copiedTimer !== undefined) window.clearTimeout(copiedTimer)
})

const usage = computed(() => {
  const input = props.message.inputTokens ?? 0
  const output = props.message.outputTokens ?? 0
  const hit = props.message.cacheHitTokens ?? 0
  const miss = props.message.cacheMissTokens || Math.max(0, input - hit)
  return { input, output, hit, miss }
})

/** 上下文构成与总量：优先使用对话级统计，缺省时按本条消息兜底 */
const breakdown = computed<AiChatContextTotals>(() => {
  if (props.totals) return props.totals
  const input = usage.value.input
  /** 上下文占用取最后一次模型调用的输入 token 数，避免多步累加虚高 */
  const context = props.message.contextTokens || input
  const system = Math.min(props.message.contextSystemTokens ?? 0, context)
  const tool = Math.min(props.message.contextToolTokens ?? 0, Math.max(0, context - system))
  return {
    system,
    tool,
    dialog: Math.max(0, context - system - tool),
    context,
    input,
    output: usage.value.output,
    total: input + usage.value.output,
  }
})

/** 模型上下文窗口：优先使用模型配置，其次使用服务端下发的实际生效窗口 */
const contextWindow = computed(() => {
  const configured = props.model?.context_window
  if (typeof configured === 'number' && configured > 0) return configured
  const effective = props.model?.effective_context_window
  if (typeof effective === 'number' && effective > 0) return effective
  return 1_000_000
})

const contextPercent = computed(() => {
  if (contextWindow.value <= 0) return 0
  return Math.max(
    0,
    Math.min(100, Math.round((breakdown.value.context / contextWindow.value) * 100)),
  )
})

/** 各项占当前上下文占用的比例 */
function shareText(value: number): string {
  const total = breakdown.value.context
  if (total <= 0) return '0%'
  return `${((value / total) * 100).toFixed(1)}%`
}

const contextWindowLabel = computed(() => `${Math.round(contextWindow.value / 1000)}K`)

/** 上下文窗口来源说明：模型未显式配置时提示是推断值还是服务端默认值 */
const contextWindowNote = computed(() => {
  const source = props.model?.context_window_source
  if (!source || source === 'model') return ''
  const tokens = contextWindowLabel.value
  if (source === 'inferred') {
    const label = props.model?.context_window_label || '已知模型族'
    return `模型未配置上下文长度，已按 ${label} 推断为 ${tokens}`
  }
  return `模型未配置上下文长度，暂按服务端默认 ${tokens} 计算`
})

const RING_RADIUS = 6
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
const ringDash = computed(() => (contextPercent.value / 100) * RING_CIRCUMFERENCE)

/** 以本轮结束时间判断峰谷时段；历史消息按消息自身时间还原当时价格 */
const endedAt = computed(() => {
  const start = props.message.startedAt
  if (!start) return Date.now()
  return start + (props.message.durationMs ?? 0)
})

const costInfo = computed(() =>
  calculateDeepSeekCost(
    props.model?.model || props.model?.name || 'deepseek-flash',
    {
      inputTokens: usage.value.input,
      outputTokens: usage.value.output,
      cacheHitTokens: usage.value.hit,
      cacheMissTokens: usage.value.miss,
    },
    endedAt.value,
  ),
)

const costText = computed(() => {
  const cost = costInfo.value.cost
  if (cost === 0) return '0.0000'
  if (cost < 0.0001) return '<0.0001'
  return cost.toFixed(4)
})

const costTitle = computed(() => {
  const { period, rate } = costInfo.value
  const label = period === 'peak' ? '高峰时段' : '空闲时段'
  return `${label}计价（元/百万 tokens）：缓存命中 ¥${rate.cacheHit}，缓存未命中 ¥${rate.cacheMiss}，输出 ¥${rate.output}`
})

function formatNumber(value: number): string {
  return value.toLocaleString('zh-CN')
}

/** 输出吞吐速度（tokens/s）：输出 token 数 / 本轮模型 API 调用累计耗时 */
const throughput = computed(() => {
  const output = usage.value.output
  const ms = props.message.apiDurationMs ?? 0
  if (output <= 0 || ms <= 0) return null
  return output / (ms / 1000)
})

const throughputText = computed(() => {
  const value = throughput.value
  if (value === null) return '—'
  return value >= 100 ? value.toFixed(0) : value.toFixed(1)
})
</script>

<template>
  <div class="ai-chat__msgbar">
    <div class="ai-chat__msgbar-row">
      <div class="ai-chat__msg-actions">
        <button
          type="button"
          class="ai-chat__msg-action"
          title="复制这次对话"
          :disabled="!copyText"
          @click="copyAnswer"
        >
          <Check v-if="copied" :size="12" />
          <Copy v-else :size="12" />
        </button>
        <button
          v-if="canRetry !== false"
          type="button"
          class="ai-chat__msg-action"
          title="重试"
          :disabled="busy"
          @click="emit('retry')"
        >
          <RotateCcw :size="12" />
        </button>
        <button
          type="button"
          class="ai-chat__msg-action"
          title="Fork 新对话"
          @click="emit('fork')"
        >
          <Split :size="13" class="ai-chat__fork-icon" />
        </button>
      </div>

      <div class="ai-chat__msgbar-right">
        <div class="ai-chat__usage">
          <button
            type="button"
            class="ai-chat__msg-action"
            aria-label="本次用量与费用"
          >
            <Gauge :size="12" />
          </button>
          <div class="ai-chat__usage-pop" role="tooltip">
            <div class="ai-chat__usage-row">
              <span>输入</span>
              <span>{{ formatNumber(usage.input) }}</span>
            </div>
            <div class="ai-chat__usage-row">
              <span>输出</span>
              <span>{{ formatNumber(usage.output) }}</span>
            </div>
            <div class="ai-chat__usage-row" title="输出 token 数 ÷ 模型 API 调用耗时">
              <span>吞吐速度</span>
              <span>{{ throughput === null ? '—' : `${throughputText} tokens/s` }}</span>
            </div>
            <div class="ai-chat__usage-row">
              <span>缓存命中</span>
              <span class="ai-chat__cache-hit">{{ formatNumber(usage.hit) }}</span>
            </div>
            <div class="ai-chat__usage-row">
              <span>缓存未命中</span>
              <span class="ai-chat__cache-miss">{{ formatNumber(usage.miss) }}</span>
            </div>
            <div class="ai-chat__usage-row is-total">
              <span>{{ costInfo.period === 'peak' ? '高峰时段' : '空闲时段' }}</span>
              <span
                class="ai-chat__cost"
                :class="costInfo.period === 'peak' ? 'is-peak' : 'is-off'"
                :title="costTitle"
              >
                ¥{{ costText }}
              </span>
            </div>
          </div>
        </div>

        <div class="ai-chat__context">
          <button
            type="button"
            class="ai-chat__context-btn"
            :aria-label="`上下文使用率 ${contextPercent}%`"
          >
            <svg class="ai-chat__ring" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <circle
                class="ai-chat__ring-bg"
                cx="8"
                cy="8"
                :r="RING_RADIUS"
                fill="none"
                stroke-width="2"
              />
              <circle
                class="ai-chat__ring-fg"
                cx="8"
                cy="8"
                :r="RING_RADIUS"
                fill="none"
                stroke-width="2"
                :stroke-dasharray="`${ringDash} ${RING_CIRCUMFERENCE}`"
              />
            </svg>
            <span>{{ contextPercent }}%</span>
          </button>
          <div class="ai-chat__context-pop" role="tooltip">
            <span class="ai-chat__context-pop-title">上下文使用率</span>
            <span class="ai-chat__context-pop-value">
              {{ contextPercent }}% of {{ contextWindowLabel }}
            </span>
            <span v-if="contextWindowNote" class="ai-chat__context-note">
              {{ contextWindowNote }}
            </span>
            <div class="ai-chat__context-list">
              <div class="ai-chat__context-row">
                <span>系统提示词</span>
                <span>{{ formatNumber(breakdown.system) }} · {{ shareText(breakdown.system) }}</span>
              </div>
              <div class="ai-chat__context-row">
                <span>工具调用</span>
                <span>{{ formatNumber(breakdown.tool) }} · {{ shareText(breakdown.tool) }}</span>
              </div>
              <div class="ai-chat__context-row">
                <span>对话内容</span>
                <span>{{ formatNumber(breakdown.dialog) }} · {{ shareText(breakdown.dialog) }}</span>
              </div>
            </div>
            <div class="ai-chat__context-list is-summary">
              <div class="ai-chat__context-row is-strong">
                <span>当前上下文</span>
                <span>{{ formatNumber(breakdown.context) }}</span>
              </div>
              <div class="ai-chat__context-row">
                <span>累计输入</span>
                <span>{{ formatNumber(breakdown.input) }}</span>
              </div>
              <div class="ai-chat__context-row">
                <span>累计输出</span>
                <span>{{ formatNumber(breakdown.output) }}</span>
              </div>
              <div class="ai-chat__context-row">
                <span>累计消耗</span>
                <span>{{ formatNumber(breakdown.total) }}</span>
              </div>
            </div>
            <button
              type="button"
              class="ai-chat__context-compact"
              :disabled="busy || compacting"
              @click="emit('compact')"
            >
              <LoaderCircle
                v-if="compacting"
                :size="11"
                class="ai-chat__context-compact-spin"
              />
              <Scissors v-else :size="11" />
              {{ compacting ? '压缩中…' : '压缩上下文' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-chat__msgbar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 2px;
}

.ai-chat__msgbar-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ai-chat__msg-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.ai-chat__msg-action {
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
  color: var(--text-subtle);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-chat__msg-action:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.ai-chat__msg-action:disabled {
  opacity: 0.4;
  cursor: default;
}

.ai-chat__msg-action:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

/* lucide Split 顺时针旋转 90°，呈现水平主干向右上下分叉的分支图标 */
.ai-chat__fork-icon {
  flex-shrink: 0;
  transform: rotate(90deg);
}

.ai-chat__context {
  position: relative;
  display: flex;
  flex-shrink: 0;
  align-items: center;
}

.ai-chat__context-btn {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 4px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11px;
  cursor: default;
}

.ai-chat__context-btn:hover,
.ai-chat__context-btn:focus-visible {
  background: var(--surface-hover);
  color: var(--text);
  outline: none;
}

.ai-chat__ring {
  flex-shrink: 0;
  transform: rotate(-90deg);
}

.ai-chat__ring-bg {
  stroke: var(--border);
}

.ai-chat__ring-fg {
  stroke: var(--accent);
  transition: stroke-dasharray 150ms ease;
}

.ai-chat__context-pop,
.ai-chat__usage-pop {
  position: absolute;
  right: 0;
  bottom: calc(100% + 9px);
  z-index: 20;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  white-space: nowrap;
  opacity: 0;
  visibility: hidden;
  transform: translateY(3px);
  pointer-events: none;
  transition:
    opacity 140ms ease,
    transform 140ms ease,
    visibility 140ms;
}

/* 小三角指向触发按钮 */
.ai-chat__context-pop::after,
.ai-chat__usage-pop::after {
  content: '';
  position: absolute;
  top: 100%;
  width: 8px;
  height: 8px;
  margin-top: -5px;
  background: var(--surface);
  border-right: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  transform: rotate(45deg);
}

.ai-chat__context-pop {
  gap: 4px;
  min-width: 196px;
  padding: 10px 12px;
  line-height: 1.4;
}

.ai-chat__context-pop::after {
  right: 10px;
}

.ai-chat__context:hover .ai-chat__context-pop,
.ai-chat__context:focus-within .ai-chat__context-pop,
.ai-chat__usage:hover .ai-chat__usage-pop,
.ai-chat__usage:focus-within .ai-chat__usage-pop {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
  pointer-events: auto;
}

/* 覆盖触发按钮与浮层之间的空隙，鼠标移入浮层时保持悬停 */
.ai-chat__context:hover::before,
.ai-chat__context:focus-within::before {
  content: '';
  position: absolute;
  right: 0;
  bottom: 100%;
  left: 0;
  z-index: 19;
  height: 9px;
}

.ai-chat__context-compact {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 24px;
  margin-top: 4px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface-hover);
  color: var(--text);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.ai-chat__context-compact:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-text);
}

.ai-chat__context-compact:disabled {
  opacity: 0.5;
  cursor: default;
}

.ai-chat__context-compact-spin {
  animation: ai-chat-context-compact-spin 900ms linear infinite;
}

@keyframes ai-chat-context-compact-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__context-compact {
    transition: none;
  }

  .ai-chat__context-compact-spin {
    animation: none;
  }
}

.ai-chat__context-pop-title {
  color: var(--text-muted);
  font-size: 11px;
}

.ai-chat__context-pop-value {
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.ai-chat__context-note {
  color: var(--text-subtle);
  font-size: 10px;
  line-height: 1.5;
  max-width: 220px;
  white-space: normal;
}

.ai-chat__context-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}

.ai-chat__context-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  color: var(--text-subtle);
  font-size: 11px;
}

.ai-chat__context-row.is-strong {
  color: var(--text-muted);
}

.ai-chat__msgbar-right {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
}

.ai-chat__usage {
  position: relative;
  display: flex;
  align-items: center;
}

.ai-chat__usage-pop {
  gap: 4px;
  min-width: 168px;
  padding: 10px 12px;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.4;
}

.ai-chat__usage-pop::after {
  right: 8px;
}

.ai-chat__usage-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.ai-chat__usage-row.is-total {
  margin-top: 2px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
  color: var(--text-muted);
}

.ai-chat__cache-hit {
  color: var(--success, #2f9e44);
}

.ai-chat__cache-miss {
  color: var(--warning);
}

.ai-chat__cost.is-peak {
  color: var(--warning);
}

.ai-chat__cost.is-off {
  color: var(--text-muted);
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__msg-action,
  .ai-chat__ring-fg,
  .ai-chat__context-pop,
  .ai-chat__usage-pop {
    transition: none;
  }
}
</style>
