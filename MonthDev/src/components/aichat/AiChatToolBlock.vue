<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  ListTodo,
  LoaderCircle,
  MessageCircleQuestionMark,
  Search,
  ShieldAlert,
  Square,
  SquarePen,
  Terminal,
  Trash2,
} from 'lucide-vue-next'
import type { AiChatBlock as ChatBlock } from '../../stores/aiChat'
import { useIdePrefsStore } from '../../stores/idePrefs'
import { collapseHeight } from '../../utils/collapse'
import { vStickBottom } from '../../utils/stickBottom'

type ToolBlock = Extract<ChatBlock, { type: 'tool' }>

const props = withDefaults(
  defineProps<{
    block: ToolBlock
    /** 是否为正在流式输出的最后一个块 */
    streaming?: boolean
  }>(),
  { streaming: false },
)

const emit = defineEmits<{
  (e: 'approve', approvalId: string, approved: boolean): void
  (e: 'open-file', path: string): void
  (e: 'open-diff', payload: { path: string; original: string; modified: string }): void
  (e: 'open-terminal', sessionId: string): void
}>()

/** 写入 / 删除类工具会真的改动文件，在「仅写入类」策略下默认展开让人直接看到改了什么 */
const DEFAULT_EXPANDED_TOOLS = new Set(['write', 'delete'])

const idePrefs = useIdePrefsStore()

/** 默认展开状态由界面偏好「工具卡片默认展开」决定（仅写入类 / 全部展开 / 全部收起） */
const defaultExpanded = computed(() => {
  const mode = idePrefs.prefs.toolBlockExpand
  if (mode === 'all') return true
  if (mode === 'none') return false
  return DEFAULT_EXPANDED_TOOLS.has(props.block.tool)
})

/** 块内折叠状态：按上面的默认状态初始化，点击 header 切换 */
const expanded = ref(defaultExpanded.value)

/** 用户手动点过折叠开关后，不再被流式输出的自动展开/收起与偏好变更覆盖 */
const userToggled = ref(false)

function toolIcon(tool: string) {
  if (tool === 'command') return Terminal
  if (tool === 'search') return Search
  if (tool === 'write') return SquarePen
  if (tool === 'delete') return Trash2
  if (tool === 'question') return MessageCircleQuestionMark
  if (tool === 'plan') return ListTodo
  return FileText
}

/** ask_user 工具的问答状态，存在时在工具卡片内渲染交互问答面板 */
const questionState = computed(() => props.block.question ?? null)

/** 是否包含可折叠的下发输出（命令、输出日志或改动差异）；问答内容单独渲染，不重复展示 */
const hasDetail = computed(() => {
  if (props.block.question) return false
  const detail = props.block.detail
  return Boolean(
    detail?.command || detail?.output?.length || detail?.diff?.length || detail?.webResults?.length,
  )
})

/** 联网搜索结果：只保留 http/https 链接，避免渲染 javascript: 之类的危险地址 */
const webResults = computed(() => {
  const items = props.block.detail?.webResults ?? []
  return items
    .filter((item) => /^https?:\/\//i.test(item.url))
    .map((item) => ({
      ...item,
      host: hostOf(item.url),
      meta: [hostOf(item.url), item.publishedAt, item.engines?.join('/')]
        .filter(Boolean)
        .join(' · '),
    }))
})

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** 文件类工具摘要：拆出可点击的文件路径、行号范围与 +/− 行数 */
const FILE_TITLES = new Set(['读取文件', '写入文件', '修改文件', '删除文件'])

interface SummaryView {
  path: string
  rest: string
  added?: string
  removed?: string
}

const summaryView = computed<SummaryView>(() => {
  const summary = props.block.summary
  if (!FILE_TITLES.has(props.block.title)) return { path: '', rest: summary }

  const diffMatch = /^(.*?)\s+(\+\d+)\s+([−-]\d+)$/.exec(summary)
  if (diffMatch) {
    return { path: diffMatch[1], rest: '', added: diffMatch[2], removed: diffMatch[3] }
  }
  const rangeMatch = /^(.*?)(\s+·\s+.*)$/.exec(summary)
  if (rangeMatch) return { path: rangeMatch[1], rest: rangeMatch[2] }
  const deletedMatch = /^(.*?)(\s+已删除)$/.exec(summary)
  if (deletedMatch) return { path: deletedMatch[1], rest: deletedMatch[2] }
  return { path: summary, rest: '' }
})

const DIFF_TITLES = new Set(['写入文件', '修改文件', '删除文件'])

/** 由工具返回的差异行拼出修改前后的文本，用于打开对比视图 */
function buildDiffText(block: ToolBlock) {
  const diff = block.detail?.diff
  if (!diff?.length) return null
  const original: string[] = []
  const modified: string[] = []
  for (const line of diff) {
    if (line.type === 'context') {
      if (line.text.startsWith('@@')) continue
      original.push(line.text)
      modified.push(line.text)
    } else if (line.type === 'add') {
      modified.push(line.text)
    } else if (line.type === 'remove') {
      original.push(line.text)
    }
  }
  return { original: original.join('\n'), modified: modified.join('\n') }
}

/** 文件写入/修改/删除类操作优先打开对比视图，其余文件操作直接打开文件 */
function openToolPath() {
  const path = summaryView.value.path
  if (!path) return
  if (DIFF_TITLES.has(props.block.title)) {
    const built = buildDiffText(props.block)
    if (built) {
      emit('open-diff', { path, ...built })
      return
    }
  }
  emit('open-file', path)
}

function toggleTool() {
  if (!hasDetail.value) return
  userToggled.value = true
  expanded.value = !expanded.value
}

/** 终端类工具结果关联的 Agent 终端会话，可在终端面板中直接打开 */
const terminalId = computed(() => {
  if (props.block.title === '关闭终端' || props.block.state === 'error') return ''
  return props.block.detail?.terminalId ?? ''
})

function openTerminal() {
  if (terminalId.value) emit('open-terminal', terminalId.value)
}

function approvalLabel(block: ToolBlock) {
  if (!block.approval) return ''
  if (block.approval.state === 'pending') return '等待审批'
  if (block.approval.state === 'approved') return '已允许'
  if (block.approval.state === 'canceled') return '已取消'
  return '已拒绝'
}

/** 正在等用户审批：卡片整体高亮并在标题行带徽标，折叠或滚远时也能一眼看到 */
const awaitingApproval = computed(() => props.block.approval?.state === 'pending')

/** 当前正在执行/输出的块自动展开，结束后回到各自的默认状态（写入类保持展开） */
watch(
  () => props.streaming && hasDetail.value,
  (active, wasActive) => {
    if (userToggled.value) return
    if (active) expanded.value = true
    else if (wasActive) expanded.value = defaultExpanded.value
  },
  { immediate: true },
)

/** 在设置里改了「工具卡片默认展开」：没手动折过的块立即跟着变（手动折过的保持用户选择） */
watch(defaultExpanded, (next) => {
  if (!userToggled.value) expanded.value = next
})
</script>

<template>
  <div
    class="ai-chat__tool"
    :class="{ 'is-error': block.state === 'error', 'is-awaiting-approval': awaitingApproval }"
  >
    <div
      class="ai-chat__tool-head"
      :class="{ 'is-toggle': hasDetail }"
      role="button"
      :tabindex="hasDetail ? 0 : undefined"
      :aria-expanded="hasDetail ? expanded : undefined"
      @click="toggleTool"
      @keydown.enter.prevent="toggleTool"
      @keydown.space.prevent="toggleTool"
    >
      <component :is="toolIcon(block.tool)" :size="12" class="ai-chat__tool-icon" />
      <span class="ai-chat__tool-title">{{ block.title }}</span>
      <span
        class="ai-chat__tool-summary"
        :title="block.state === 'running' ? block.summary : undefined"
      >
        <template v-if="summaryView.path">
          <button
            type="button"
            class="ai-chat__tool-path"
            title="打开文件"
            @click.stop="openToolPath"
          >
            {{ summaryView.path }}
          </button>
          <span v-if="summaryView.rest" class="ai-chat__tool-summary-rest">{{
            summaryView.rest
          }}</span>
        </template>
        <span v-else class="ai-chat__tool-summary-text">{{ summaryView.rest }}</span>
        <span v-if="summaryView.added" class="ai-chat__tool-add">{{ summaryView.added }}</span>
        <span v-if="summaryView.removed" class="ai-chat__tool-del">{{
          summaryView.removed
        }}</span>
      </span>
      <button
        v-if="terminalId"
        type="button"
        class="ai-chat__tool-terminal"
        title="在终端面板中打开"
        @click.stop="openTerminal"
      >
        打开终端
      </button>
      <span v-if="awaitingApproval" class="ai-chat__approval-badge">
        <ShieldAlert :size="11" />
        待审批
      </span>
      <LoaderCircle v-if="block.state === 'running'" :size="12" class="ai-chat__spin" />
      <Check v-else-if="block.state === 'done'" :size="12" class="ai-chat__ok" />
      <Square v-else-if="block.state === 'stopped'" :size="10" class="ai-chat__stopped" />
      <ChevronDown
        :size="12"
        class="ai-chat__tool-chevron"
        :class="{
          'is-collapsed': hasDetail && !expanded,
          'is-hidden': !hasDetail,
        }"
      />
    </div>

    <div
      v-if="block.approval"
      class="ai-chat__approval"
      :class="{ 'is-pending': awaitingApproval }"
    >
      <span class="ai-chat__approval-label">{{ approvalLabel(block) }}</span>
      <div v-if="block.approval.state === 'pending'" class="ai-chat__approval-actions">
        <button
          type="button"
          class="ai-chat__approve"
          @click="emit('approve', block.approval.id, true)"
        >
          允许
        </button>
        <button
          type="button"
          class="ai-chat__reject"
          @click="emit('approve', block.approval.id, false)"
        >
          拒绝
        </button>
      </div>
    </div>

    <div
      v-if="questionState && questionState.state !== 'pending'"
      class="ai-chat__question"
    >
      <div
        v-for="(item, qIndex) in questionState.questions"
        :key="qIndex"
        class="ai-chat__question-item"
      >
        <div class="ai-chat__question-head">
          <span v-if="item.header" class="ai-chat__question-tag">{{ item.header }}</span>
          <span class="ai-chat__question-text">{{ item.question }}</span>
        </div>

        <div v-if="questionState.state === 'answered'" class="ai-chat__question-result">
          <span
            v-for="(answer, aIndex) in questionState.answers[qIndex] ?? []"
            :key="aIndex"
            class="ai-chat__question-answer-chip"
          >
            {{ answer }}
          </span>
          <span v-if="!questionState.answers[qIndex]?.length" class="ai-chat__question-muted">
            未回答
          </span>
        </div>
        <div v-else class="ai-chat__question-result">
          <span class="ai-chat__question-muted">已取消回答</span>
        </div>
      </div>
    </div>

    <Transition v-bind="collapseHeight">
      <div v-if="hasDetail && expanded" class="ai-chat__tool-detail">
        <pre v-if="block.detail?.command" v-stick-bottom class="ai-chat__cmd">{{
          block.detail.command
        }}</pre>
        <div v-if="webResults.length" v-stick-bottom class="ai-chat__links">
          <a
            v-for="(item, index) in webResults"
            :key="`${index}-${item.url}`"
            class="ai-chat__link"
            :href="item.url"
            target="_blank"
            rel="noopener noreferrer"
            :title="item.url"
          >
            <span class="ai-chat__link-index">{{ index + 1 }}</span>
            <span class="ai-chat__link-body">
              <span class="ai-chat__link-title">{{ item.title || item.url }}</span>
              <span class="ai-chat__link-meta">{{ item.meta }}</span>
              <span v-if="item.snippet" class="ai-chat__link-snippet">{{ item.snippet }}</span>
            </span>
            <ExternalLink :size="11" class="ai-chat__link-icon" />
          </a>
        </div>
        <pre
          v-else-if="block.detail?.output?.length"
          v-stick-bottom
          class="ai-chat__out"
        >{{ block.detail.output.join('\n') }}</pre>
        <div v-if="block.detail?.diff?.length" v-stick-bottom class="ai-chat__diff">
          <div
            v-for="(line, lineIndex) in block.detail.diff"
            :key="lineIndex"
            class="ai-chat__diff-line"
            :class="`is-${line.type}`"
          >
            {{ line.text }}
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.ai-chat__tool {
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.ai-chat__tool.is-error {
  border-color: var(--danger);
}

.ai-chat__tool-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  text-align: left;
}

.ai-chat__tool-head.is-toggle {
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ai-chat__tool-head.is-toggle:hover {
  background: var(--surface-hover);
}

.ai-chat__tool-head:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ai-chat__tool-icon {
  flex-shrink: 0;
}

.ai-chat__tool-title {
  flex-shrink: 0;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
}

.ai-chat__tool-summary {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-family: var(--font-mono);
  font-size: 11px;
}

.ai-chat__tool-summary-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 工具行中的文件路径可点击，在编辑器中打开对应文件 */
.ai-chat__tool-path {
  min-width: 0;
  padding: 0;
  overflow: hidden;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.ai-chat__tool-path:hover {
  color: var(--accent);
  text-decoration: underline;
}

.ai-chat__tool-path:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
  border-radius: 2px;
}

.ai-chat__tool-summary-rest {
  flex-shrink: 0;
  white-space: nowrap;
}

.ai-chat__tool-terminal {
  flex-shrink: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent);
  font-family: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.ai-chat__tool-terminal:hover {
  text-decoration: underline;
}

.ai-chat__tool-terminal:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
  border-radius: 2px;
}

.ai-chat__tool-add,
.ai-chat__tool-del {
  flex-shrink: 0;
  white-space: nowrap;
}

.ai-chat__tool-add {
  color: var(--success, #2f9e44);
}

.ai-chat__tool-del {
  color: var(--danger);
}

.ai-chat__ok {
  flex-shrink: 0;
  color: var(--success, #2f9e44);
}

.ai-chat__stopped {
  flex-shrink: 0;
  color: var(--text-subtle);
}

.ai-chat__tool-chevron {
  flex-shrink: 0;
  color: var(--text-subtle);
  transition: transform 150ms ease;
}

.ai-chat__tool-chevron.is-collapsed {
  transform: rotate(-90deg);
}

/* 无下发输出的工具行隐藏箭头但保留占位，保证各行状态图标右侧对齐 */
.ai-chat__tool-chevron.is-hidden {
  visibility: hidden;
}

/* 待审批卡片高亮：浅强调底色 + 强调色边框，与普通工具行拉开差距 */
.ai-chat__tool.is-awaiting-approval {
  border-color: var(--accent-line);
  background: var(--accent-soft);
}

/* 待审批徽标：沿用页面标签的「浅底 + 强调色文字」（对齐 ai-chat__qa-tag / question-tag），
   只是窄一号并加浅描边，保证在 accent-soft 卡片底色上仍能看清 */
.ai-chat__approval-badge {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 3px;
  padding: 0 5px;
  border: 1px solid var(--accent-line);
  border-radius: 999px;
  background: var(--surface);
  color: var(--accent);
  font-size: 10px;
  font-weight: 500;
  line-height: 14px;
}

.ai-chat__approval {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-top: 1px solid var(--border);
}

.ai-chat__approval-label {
  color: var(--text-muted);
  font-size: 11.5px;
}

/* 待审批时审批条与卡片同为浅强调底，不再往下叠一层白底 */
.ai-chat__approval.is-pending {
  border-top-color: var(--accent-line);
  background: transparent;
}

.ai-chat__approval.is-pending .ai-chat__approval-label {
  color: var(--accent);
  font-weight: 600;
}

.ai-chat__approval-actions {
  display: flex;
  gap: 6px;
}

.ai-chat__approve,
.ai-chat__reject {
  height: 22px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ai-chat__approve {
  color: var(--text);
}

.ai-chat__approve:hover {
  background: var(--surface-hover);
}

.ai-chat__reject {
  color: var(--danger);
}

.ai-chat__reject:hover {
  background: var(--danger-soft);
}

/* 待审批时主操作（允许）沿用页面主按钮的深色实心（UiButton primary / ai-chat__qa-submit），
   拒绝保持危险色描边；两个按钮的尺寸与其余状态一致，避免待审批时整块跳一格 */
.ai-chat__approval.is-pending .ai-chat__approve {
  border-color: var(--solid-bg);
  background: var(--solid-bg);
  color: var(--solid-text);
}

.ai-chat__approval.is-pending .ai-chat__approve:hover {
  border-color: var(--solid-bg-hover);
  background: var(--solid-bg-hover);
}

.ai-chat__approval.is-pending .ai-chat__reject {
  border-color: var(--danger-line);
}

/* ask_user 问答结果：交互弹窗位于输入框上方，这里只展示已提交的回答 */
.ai-chat__question {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border-top: 1px solid var(--border);
  background: var(--surface);
}

.ai-chat__question-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.ai-chat__question-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.ai-chat__question-tag {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
}

.ai-chat__question-text {
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.5;
  word-break: break-word;
}

.ai-chat__question-result {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.ai-chat__question-answer-chip {
  padding: 1px 7px;
  border-radius: 4px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 11.5px;
  line-height: 1.6;
  word-break: break-word;
}

.ai-chat__question-muted {
  color: var(--text-subtle);
  font-size: 11.5px;
}

.ai-chat__cmd,
.ai-chat__out {
  margin: 0;
  max-height: 160px;
  padding: 7px 9px;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--code-bg);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-chat__cmd {
  color: var(--text);
}

/* 联网搜索结果：一条一张可点击的链接卡片 */
.ai-chat__links {
  max-height: 260px;
  padding: 4px;
  overflow-y: auto;
  border-top: 1px solid var(--border);
  background: var(--code-bg);
}

.ai-chat__link {
  display: flex;
  gap: 7px;
  padding: 6px 7px;
  border-radius: 4px;
  color: inherit;
  text-decoration: none;
  transition: background-color 120ms ease;
}

.ai-chat__link:hover {
  background: var(--surface-hover);
}

.ai-chat__link:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ai-chat__link-index {
  flex-shrink: 0;
  width: 14px;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 16px;
  text-align: right;
}

.ai-chat__link-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ai-chat__link-title {
  display: -webkit-box;
  overflow: hidden;
  color: var(--accent);
  font-size: 12px;
  line-height: 1.45;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.ai-chat__link:hover .ai-chat__link-title {
  text-decoration: underline;
}

.ai-chat__link-meta {
  overflow: hidden;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-chat__link-snippet {
  display: -webkit-box;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.5;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.ai-chat__link-icon {
  flex-shrink: 0;
  margin-top: 3px;
  color: var(--text-subtle);
}

.ai-chat__link:hover .ai-chat__link-icon {
  color: var(--accent);
}

.ai-chat__diff {
  max-height: 220px;
  padding: 6px 0;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--code-bg);
  font-family: var(--font-mono);
  font-size: 10.5px;
  line-height: 1.6;
}

.ai-chat__diff-line {
  padding: 0 9px;
  white-space: pre-wrap;
  word-break: break-all;
}

.ai-chat__diff-line.is-add {
  background: rgba(47, 158, 68, 0.12);
  color: var(--success, #2f9e44);
}

.ai-chat__diff-line.is-remove {
  background: rgba(224, 49, 49, 0.12);
  color: var(--danger);
}

.ai-chat__diff-line.is-context {
  color: var(--text-muted);
}

.ai-chat__spin {
  animation: ai-chat-spin 900ms linear infinite;
}

@keyframes ai-chat-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__tool-chevron {
    transition: none;
  }

  .ai-chat__tool-head.is-toggle {
    transition: none;
  }

  .ai-chat__approve,
  .ai-chat__reject {
    transition: none;
  }

  .ai-chat__link {
    transition: none;
  }

  .ai-chat__spin {
    animation: none;
  }
}
</style>
