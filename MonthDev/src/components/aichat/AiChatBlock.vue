<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Brain,
  Check,
  ChevronDown,
  FileText,
  ListTodo,
  LoaderCircle,
  MessageCircleQuestionMark,
  Scissors,
  Search,
  Square,
  SquarePen,
  Terminal,
  Trash2,
} from 'lucide-vue-next'
import MarkdownIt from 'markdown-it'
import type { AiChatBlock as ChatBlock } from '../../stores/aiChat'
import { collapseHeight } from '../../utils/collapse'
import { vStickBottom } from '../../utils/stickBottom'

const props = withDefaults(
  defineProps<{
    block: ChatBlock
    /** 是否为正在流式输出的最后一个块，用于在思考块上显示“思考中…” */
    streaming?: boolean
  }>(),
  { streaming: false },
)

const emit = defineEmits<{
  (e: 'approve', approvalId: string, approved: boolean): void
  (e: 'open-file', path: string): void
  (e: 'open-diff', payload: { path: string; original: string; modified: string }): void
  (e: 'open-terminal', sessionId: string): void
  (e: 'preview-image', src: string): void
}>()

const PATH_EXT_RE =
  /\.(vue|tsx?|jsx?|mjs|cjs|json|jsonc|md|mdx|css|scss|less|html|htm|svg|png|jpe?g|gif|webp|ico|py|java|kt|go|rs|c|cc|cpp|h|hpp|cs|php|rb|swift|dart|sh|ps1|bat|cmd|yml|yaml|toml|ini|env|xml|sql|txt|lock|conf|cfg)$/i

/** 判断 Markdown 行内代码是否像项目内文件路径（已知扩展名且不含空白） */
function looksLikePath(text: string): boolean {
  if (!text || /\s/.test(text) || !PATH_EXT_RE.test(text)) return false
  return /^[\w.@/-][\w.@/-]*$/.test(text)
}

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true })
const linkOpen =
  markdown.renderer.rules.link_open ??
  ((tokens, index, options, _, self) => self.renderToken(tokens, index, options))
markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index].attrSet('target', '_blank')
  tokens[index].attrSet('rel', 'noopener noreferrer')
  return linkOpen(tokens, index, options, env, self)
}

const rawCodeInline =
  markdown.renderer.rules.code_inline ??
  ((tokens, index, options, _, self) => self.renderToken(tokens, index, options))
markdown.renderer.rules.code_inline = (tokens, index, options, env, self) => {
  const token = tokens[index]
  if (token && looksLikePath(token.content)) {
    token.attrJoin('class', 'ai-chat__code-path')
    token.attrSet('title', '打开文件')
  }
  return rawCodeInline(tokens, index, options, env, self)
}

/** 表格外包一层滚动容器，窄面板下宽表格横向滚动而不撑破布局 */
markdown.renderer.rules.table_open = () => '<div class="ai-chat__table-wrap"><table>\n'
markdown.renderer.rules.table_close = () => '</table></div>\n'

function renderText(text: string) {
  return markdown.render(text)
}

/** 点击正文中可识别的文件路径时在编辑器打开对应文件 */
function handleTextClick(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target.closest('code.ai-chat__code-path') : null
  if (!target) return
  emit('open-file', (target.textContent ?? '').trim())
}

/** 双击正文中的图片时交给外层放大预览 */
function handleTextDblclick(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target.closest('img') : null
  const src = target?.getAttribute('src') ?? ''
  if (!src) return
  emit('preview-image', src)
}

/** 块内折叠状态默认收起，点击 header 展开/收起 */
const expanded = ref(false)

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`
  return String(value)
}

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
const questionState = computed(() => {
  const block = props.block
  if (block.type !== 'tool') return null
  return block.question ?? null
})

/** 是否包含可折叠的下发输出（命令、输出日志或改动差异）；问答内容单独渲染，不重复展示 */
const hasDetail = computed(() => {
  const block = props.block
  if (block.type !== 'tool') return false
  if (block.question) return false
  const detail = block.detail
  return Boolean(detail?.command || detail?.output?.length || detail?.diff?.length)
})

/** 文件类工具摘要：拆出可点击的文件路径、行号范围与 +/− 行数 */
const FILE_TITLES = new Set(['读取文件', '写入文件', '修改文件', '删除文件'])

interface SummaryView {
  path: string
  rest: string
  added?: string
  removed?: string
}

const summaryView = computed<SummaryView>(() => {
  const block = props.block
  if (block.type !== 'tool') return { path: '', rest: '' }
  const summary = block.summary
  if (!FILE_TITLES.has(block.title)) return { path: '', rest: summary }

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
function buildDiffText(block: Extract<ChatBlock, { type: 'tool' }>) {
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
  const block = props.block
  if (block.type === 'tool' && DIFF_TITLES.has(block.title)) {
    const built = buildDiffText(block)
    if (built) {
      emit('open-diff', { path, ...built })
      return
    }
  }
  emit('open-file', path)
}

function toggleTool() {
  if (!hasDetail.value) return
  expanded.value = !expanded.value
}

/** 终端类工具结果关联的 Agent 终端会话，可在终端面板中直接打开 */
const terminalId = computed(() => {
  const block = props.block
  if (block.type !== 'tool' || block.title === '关闭终端' || block.state === 'error') return ''
  return block.detail?.terminalId ?? ''
})

function openTerminal() {
  if (terminalId.value) emit('open-terminal', terminalId.value)
}

function approvalLabel(block: Extract<ChatBlock, { type: 'tool' }>) {
  if (!block.approval) return ''
  if (block.approval.state === 'pending') return '等待审批'
  if (block.approval.state === 'approved') return '已允许'
  if (block.approval.state === 'canceled') return '已取消'
  return '已拒绝'
}

/** 当前正在执行/输出的块自动展开，执行完或输出结束后自动收起 */
watch(
  () => props.streaming && (props.block.type === 'think' || hasDetail.value),
  (active, wasActive) => {
    if (active) expanded.value = true
    else if (wasActive) expanded.value = false
  },
  { immediate: true },
)
</script>

<template>
  <div
    v-if="block.type === 'text'"
    class="ai-chat__text"
    v-html="renderText(block.text)"
    @click="handleTextClick"
    @dblclick="handleTextDblclick"
  />

  <div v-else-if="block.type === 'think'" class="ai-chat__think">
    <button
      type="button"
      class="ai-chat__think-head"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <Brain :size="12" class="ai-chat__think-icon" />
      <span class="ai-chat__think-title">思考过程</span>
      <span v-if="streaming" class="ai-chat__think-hint">思考中…</span>
      <ChevronDown
        :size="12"
        class="ai-chat__tool-chevron"
        :class="{ 'is-collapsed': !expanded }"
      />
    </button>
    <Transition v-bind="collapseHeight">
      <div v-if="expanded" v-stick-bottom class="ai-chat__think-body">{{ block.text }}</div>
    </Transition>
  </div>

  <div v-else-if="block.type === 'compaction'" class="ai-chat__compaction">
    <Scissors :size="11" class="ai-chat__compaction-icon" />
    <span class="ai-chat__compaction-text">
      已压缩上下文<span v-if="block.compacted_messages > 0"
        >：{{ block.compacted_messages }} 条消息</span
      >
    </span>
    <span class="ai-chat__compaction-tokens">
      {{ formatTokens(block.tokens_before) }} → {{ formatTokens(block.tokens_after) }} tokens
    </span>
  </div>

  <div v-else class="ai-chat__tool" :class="{ 'is-error': block.state === 'error' }">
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
      <span class="ai-chat__tool-summary">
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

    <div v-if="block.approval" class="ai-chat__approval">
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
        <pre v-if="block.detail?.output?.length" v-stick-bottom class="ai-chat__out">{{
          block.detail.output.join('\n')
        }}</pre>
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
.ai-chat__compaction {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 5px;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.5;
}

.ai-chat__compaction-icon {
  flex-shrink: 0;
}

.ai-chat__compaction-text {
  white-space: nowrap;
}

.ai-chat__compaction-tokens {
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 10.5px;
  opacity: 0.8;
}

.ai-chat__text {
  flex-shrink: 0;
  margin: 0;
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.7;
  word-break: break-word;
}

.ai-chat__text :deep(p) {
  margin: 0 0 6px;
}

.ai-chat__text :deep(p:last-child) {
  margin-bottom: 0;
}

.ai-chat__text :deep(img) {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 6px 0;
  border-radius: 8px;
  cursor: zoom-in;
}

/* 对话内 Markdown 标题收敛到正文字号附近，避免占用过多垂直空间 */
.ai-chat__text :deep(h1),
.ai-chat__text :deep(h2),
.ai-chat__text :deep(h3),
.ai-chat__text :deep(h4),
.ai-chat__text :deep(h5),
.ai-chat__text :deep(h6) {
  margin: 10px 0 6px;
  font-weight: 600;
  line-height: 1.5;
}

.ai-chat__text :deep(h1),
.ai-chat__text :deep(h2) {
  font-size: 14px;
}

.ai-chat__text :deep(h3),
.ai-chat__text :deep(h4) {
  font-size: 12.5px;
}

.ai-chat__text :deep(h5),
.ai-chat__text :deep(h6) {
  font-size: 12px;
  color: var(--text-muted);
}

.ai-chat__text :deep(h1:first-child),
.ai-chat__text :deep(h2:first-child),
.ai-chat__text :deep(h3:first-child),
.ai-chat__text :deep(h4:first-child),
.ai-chat__text :deep(h5:first-child),
.ai-chat__text :deep(h6:first-child) {
  margin-top: 0;
}

.ai-chat__text :deep(ul),
.ai-chat__text :deep(ol) {
  margin: 4px 0;
  padding-left: 18px;
}

.ai-chat__text :deep(li) {
  margin: 2px 0;
}

.ai-chat__text :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-hover);
  font-family: var(--font-mono);
  font-size: 11.5px;
  word-break: break-word;
}

.ai-chat__text :deep(code.ai-chat__code-path) {
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-chat__text :deep(code.ai-chat__code-path:hover) {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.ai-chat__text :deep(pre) {
  margin: 6px 0;
  padding: 8px 9px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--code-bg);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.6;
}

.ai-chat__text :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: inherit;
}

.ai-chat__text :deep(a) {
  color: var(--accent);
}

.ai-chat__text :deep(.ai-chat__table-wrap) {
  margin: 6px 0;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
}

.ai-chat__text :deep(table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
  line-height: 1.5;
}

.ai-chat__text :deep(th),
.ai-chat__text :deep(td) {
  padding: 5px 8px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
  white-space: nowrap;
}

.ai-chat__text :deep(th) {
  background: var(--surface-muted);
  color: var(--text-muted);
  font-weight: 600;
}

.ai-chat__text :deep(tbody tr:last-child td) {
  border-bottom: none;
}

.ai-chat__think {
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.ai-chat__think-head {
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
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ai-chat__think-head:hover {
  background: var(--surface-hover);
}

.ai-chat__think-head:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ai-chat__think-icon {
  flex-shrink: 0;
}

.ai-chat__think-title {
  flex: 1;
  min-width: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.ai-chat__think-hint {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
}

.ai-chat__think-body {
  max-height: 260px;
  padding: 7px 9px;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--code-bg);
  color: var(--text-muted);
  font-size: 11.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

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

  .ai-chat__tool-head.is-toggle,
  .ai-chat__think-head,
  .ai-chat__text :deep(code.ai-chat__code-path) {
    transition: none;
  }

  .ai-chat__approve,
  .ai-chat__reject {
    transition: none;
  }

  .ai-chat__spin {
    animation: none;
  }
}
</style>
