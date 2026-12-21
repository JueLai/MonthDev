<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, MessageCircleQuestionMark } from 'lucide-vue-next'
import type { AiChatQuestion } from '../../api/aiChat'

const props = defineProps<{
  /** 当前等待用户回答的交互问题 */
  question: AiChatQuestion
}>()

const emit = defineEmits<{
  (e: 'submit', answers: string[][]): void
}>()

/** 问答弹窗当前展示的问题下标 */
const qaIndex = ref(0)
/** 每个问题已选的选项标签与自定义输入，与问题下标对齐 */
const qaSelected = ref<string[][]>([])
const qaCustom = ref<string[]>([])

watch(
  () => props.question.id,
  () => {
    qaIndex.value = 0
    const items = props.question.questions ?? []
    qaSelected.value = items.map(() => [])
    qaCustom.value = items.map(() => '')
  },
  { immediate: true },
)

const currentQuestion = computed(
  () => props.question.questions[qaIndex.value] ?? null,
)
const qaTotal = computed(() => props.question.questions.length ?? 0)

/** 统一问题类型：兼容旧数据的 multi_select 字段，明确标注 plan 为规划问答 */
function qaTypeOf(item: { type?: string; multi_select?: boolean } | null): 'single' | 'multi' | 'plan' {
  if (!item) return 'single'
  if (item.type === 'plan') return 'plan'
  if (item.type === 'multi' || item.multi_select) return 'multi'
  return 'single'
}

const currentQuestionType = computed(() => qaTypeOf(currentQuestion.value))

function toggleQaOption(label: string) {
  const item = currentQuestion.value
  if (!item) return
  const index = qaIndex.value
  const current = qaSelected.value[index] ?? []
  if (qaTypeOf(item) === 'multi') {
    qaSelected.value[index] = current.includes(label)
      ? current.filter((entry) => entry !== label)
      : [...current, label]
    return
  }
  qaSelected.value[index] = current.includes(label) ? [] : [label]
  // 单选模式下选择选项后清空自定义输入，避免同时提交两个答案
  if (qaSelected.value[index]?.length) qaCustom.value[index] = ''
}

function handleQaCustomInput(event: Event) {
  const target = event.target as HTMLInputElement | HTMLTextAreaElement | null
  if (!target) return
  const index = qaIndex.value
  const value = target.value
  qaCustom.value[index] = value
  const item = currentQuestion.value
  // 单选模式下输入自定义回答后取消已选选项
  if (item && qaTypeOf(item) === 'single' && value.trim()) qaSelected.value[index] = []
}

/** 汇总某个问题的最终回答：规划问答取整段文本，其余为已选选项加上非空的自定义文本 */
function qaAnswerOf(index: number): string[] {
  const item = props.question.questions[index]
  const type = qaTypeOf(item ?? null)
  if (type === 'plan') {
    const text = (qaCustom.value[index] ?? '').trim()
    return text ? [text] : []
  }
  const result = [...(qaSelected.value[index] ?? [])]
  const text = (qaCustom.value[index] ?? '').trim()
  if (text && (type === 'multi' || result.length === 0) && !result.includes(text)) {
    result.push(text)
  }
  return result
}

function switchQuestion(delta: number) {
  const total = qaTotal.value
  if (total <= 1) return
  qaIndex.value = Math.min(total - 1, Math.max(0, qaIndex.value + delta))
}

/** 当前是否为最后一题：只有最后一题的主按钮才是“提交”，避免中途误提交 */
const isLastQuestion = computed(() => qaIndex.value >= qaTotal.value - 1)

/** 提交回答：允许不作任何回答直接提交，未作答的问题提交空数组 */
function submitAnswers() {
  const answers = props.question.questions.map((_, index) => qaAnswerOf(index))
  emit('submit', answers)
}

/** 主按钮：非最后一题走下一题（不答也可以），最后一题才提交 */
function advanceOrSubmit() {
  if (isLastQuestion.value) submitAnswers()
  else switchQuestion(1)
}
</script>

<template>
  <div v-if="currentQuestion" class="ai-chat__qa" role="dialog" aria-label="AI 提问">
    <div class="ai-chat__qa-head">
      <MessageCircleQuestionMark :size="13" class="ai-chat__qa-icon" />
      <span class="ai-chat__qa-title">AI 提问</span>
      <span v-if="qaTotal > 1" class="ai-chat__qa-count">{{ qaIndex + 1 }} / {{ qaTotal }}</span>
    </div>
    <div class="ai-chat__qa-body">
      <div class="ai-chat__qa-question">
        <span v-if="currentQuestion.header" class="ai-chat__qa-tag">
          {{ currentQuestion.header }}
        </span>
        <span v-if="currentQuestionType === 'multi'" class="ai-chat__qa-kind">可多选</span>
        <span class="ai-chat__qa-text">{{ currentQuestion.question }}</span>
      </div>
      <template v-if="currentQuestionType === 'plan'">
        <textarea
          class="ai-chat__qa-plan"
          rows="5"
          :value="qaCustom[qaIndex] ?? ''"
          placeholder="请描述你的规划或想法…"
          @input="handleQaCustomInput"
        />
      </template>
      <template v-else>
        <div
          v-if="currentQuestion.options.length"
          class="ai-chat__qa-options"
          role="group"
          :aria-label="currentQuestion.question"
        >
          <button
            v-for="(option, oIndex) in currentQuestion.options"
            :key="oIndex"
            type="button"
            class="ai-chat__qa-option"
            :class="{ 'is-selected': qaSelected[qaIndex]?.includes(option.label) }"
            :aria-pressed="qaSelected[qaIndex]?.includes(option.label) ?? false"
            @click="toggleQaOption(option.label)"
          >
            <span
              class="ai-chat__qa-mark"
              :class="{ 'is-multi': currentQuestionType === 'multi' }"
              aria-hidden="true"
            />
            <span class="ai-chat__qa-option-text">
              <span class="ai-chat__qa-option-label">{{ option.label }}</span>
              <span v-if="option.description" class="ai-chat__qa-option-desc">
                {{ option.description }}
              </span>
            </span>
          </button>
        </div>
        <input
          class="ai-chat__qa-custom"
          type="text"
          :value="qaCustom[qaIndex] ?? ''"
          placeholder="其他（输入自定义回答）"
          @input="handleQaCustomInput"
          @keydown.enter.prevent
        />
      </template>
    </div>
    <div class="ai-chat__qa-foot">
      <button
        v-if="qaTotal > 1"
        type="button"
        class="ai-chat__qa-nav-btn"
        title="上一题"
        :disabled="qaIndex <= 0"
        @click="switchQuestion(-1)"
      >
        <ChevronLeft :size="14" />
        上一题
      </button>
      <span class="ai-chat__qa-spacer" />
      <button
        type="button"
        class="ai-chat__qa-submit"
        :title="isLastQuestion ? '提交回答' : '不答也可以直接下一步'"
        @click="advanceOrSubmit"
      >
        <template v-if="isLastQuestion">提交</template>
        <template v-else>
          下一步
          <ChevronRight :size="14" />
        </template>
      </button>
    </div>
  </div>
</template>

<style scoped>
/* AI 提问弹窗：悬浮在输入框上方，一次展示一个问题 */
.ai-chat__qa {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  left: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  max-height: min(440px, 62vh);
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 8px 24px rgb(0 0 0 / 16%);
  animation: ai-chat-qa-in 160ms ease;
}

@keyframes ai-chat-qa-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.ai-chat__qa-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 8px 10px 6px;
  color: var(--text-muted);
}

.ai-chat__qa-icon {
  flex-shrink: 0;
  color: var(--text);
}

.ai-chat__qa-title {
  flex: 1;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
}

.ai-chat__qa-count {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 17px;
}

.ai-chat__qa-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  padding: 0 10px 8px;
  overflow-y: auto;
}

.ai-chat__qa-question {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.ai-chat__qa-tag {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
}

.ai-chat__qa-kind {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
}

.ai-chat__qa-text {
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.5;
  word-break: break-word;
}

.ai-chat__qa-options {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ai-chat__qa-option {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.ai-chat__qa-option:hover {
  background: var(--surface-hover);
}

.ai-chat__qa-option.is-selected {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.ai-chat__qa-option:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.ai-chat__qa-mark {
  flex-shrink: 0;
  width: 12px;
  height: 12px;
  margin-top: 2px;
  border: 1px solid var(--text-subtle);
  border-radius: 50%;
  background: var(--surface);
  transition:
    border-color 150ms ease,
    background-color 150ms ease;
}

.ai-chat__qa-mark.is-multi {
  border-radius: 3px;
}

.ai-chat__qa-option.is-selected .ai-chat__qa-mark {
  border-color: var(--accent);
  background: var(--accent);
  box-shadow: inset 0 0 0 2px var(--surface);
}

.ai-chat__qa-option-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ai-chat__qa-option-label {
  font-size: 12px;
  font-weight: 500;
  line-height: 1.45;
  word-break: break-word;
}

.ai-chat__qa-option-desc {
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.45;
  word-break: break-word;
}

.ai-chat__qa-custom {
  box-sizing: border-box;
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  outline: none;
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease;
}

.ai-chat__qa-custom::placeholder {
  color: var(--text-subtle);
}

.ai-chat__qa-custom:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

/* 规划问答：大号自由文本框 */
.ai-chat__qa-plan {
  box-sizing: border-box;
  width: 100%;
  min-height: 128px;
  padding: 8px 9px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.6;
  outline: none;
  resize: vertical;
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease;
}

.ai-chat__qa-plan::placeholder {
  color: var(--text-subtle);
}

.ai-chat__qa-plan:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.ai-chat__qa-foot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 8px 10px;
  border-top: 1px solid var(--border);
  background: var(--bg);
}

.ai-chat__qa-spacer {
  flex: 1;
}

.ai-chat__qa-nav-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.ai-chat__qa-nav-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-text);
}

.ai-chat__qa-nav-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.ai-chat__qa-submit {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 3px;
  height: 28px;
  padding: 0 14px;
  border: 1px solid var(--text);
  border-radius: 5px;
  background: var(--text);
  color: var(--surface);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: filter 150ms ease;
}

.ai-chat__qa-submit:hover {
  filter: brightness(1.06);
}

.ai-chat__qa-nav-btn:focus-visible,
.ai-chat__qa-submit:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__qa {
    animation: none;
  }
}
</style>
