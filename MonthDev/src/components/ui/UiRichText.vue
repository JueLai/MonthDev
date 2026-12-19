<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Bold,
  Code,
  Eraser,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Strikethrough,
} from 'lucide-vue-next'
import { htmlToMarkdown, markdownToHtml } from '../../utils/richtext'

const props = withDefaults(
  defineProps<{
    placeholder?: string
    disabled?: boolean
  }>(),
  {
    placeholder: '',
    disabled: false,
  },
)

const model = defineModel<string>({ default: '' })

const editor = ref<HTMLElement | null>(null)
const empty = ref(true)
const active = ref<Record<string, boolean>>({})

/** 最近一次由编辑器产生的 Markdown，用于避免回填覆盖光标。 */
let emitted = ''

const INLINE_COMMANDS = [
  'bold',
  'italic',
  'strikeThrough',
  'insertUnorderedList',
  'insertOrderedList',
]

function queryState(command: string) {
  try {
    return document.queryCommandState(command)
  } catch {
    return false
  }
}

function currentBlockTag(): string {
  const anchor = window.getSelection()?.anchorNode
  if (!anchor || !editor.value?.contains(anchor)) return ''

  let node: Node | null = anchor
  while (node && node !== editor.value) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = (node as HTMLElement).tagName
      if (/^(P|DIV|H[1-6]|BLOCKQUOTE|LI|PRE)$/.test(tag)) return tag
    }
    node = node.parentNode
  }
  return ''
}

function refresh() {
  empty.value = !editor.value?.textContent?.trim()

  const flags: Record<string, boolean> = {}
  for (const command of INLINE_COMMANDS) flags[command] = queryState(command)
  const block = currentBlockTag()
  flags.quote = block === 'BLOCKQUOTE'
  flags.heading = block === 'H2'
  active.value = flags
}

function syncFromModel(value: string) {
  if (!editor.value || value === emitted) return
  editor.value.innerHTML = value ? markdownToHtml(value) : ''
  emitted = value
  refresh()
}

function emitChange() {
  if (!editor.value) return
  emitted = htmlToMarkdown(editor.value.innerHTML)
  model.value = emitted
  refresh()
}

function exec(command: string, value?: string) {
  if (props.disabled) return
  editor.value?.focus()
  document.execCommand(command, false, value)
  emitChange()
}

function toggleBlock(tag: 'h2' | 'blockquote') {
  exec('formatBlock', currentBlockTag() === tag.toUpperCase() ? 'p' : tag)
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function insertCode() {
  const text = window.getSelection()?.toString() ?? ''
  if (!text) return
  exec('insertHTML', `<code>${escapeHtml(text)}</code>`)
}

function insertLink() {
  const text = window.getSelection()?.toString() ?? ''
  const url = window.prompt('链接地址', 'https://')
  if (!url) return
  if (text) {
    exec('createLink', url)
    return
  }
  exec('insertHTML', `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`)
}

function handleSelectionChange() {
  if (!editor.value) return
  const anchor = window.getSelection()?.anchorNode
  if (!anchor || !editor.value.contains(anchor)) return
  refresh()
}

watch(model, (value) => syncFromModel(value))

onMounted(() => {
  syncFromModel(model.value)
  document.execCommand('styleWithCSS', false, 'false')
  document.addEventListener('selectionchange', handleSelectionChange)
})

onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', handleSelectionChange)
})
</script>

<template>
  <div class="ui-rich-text" :class="{ 'is-disabled': disabled }">
    <div class="ui-rich-text__toolbar">
      <button
        type="button"
        class="ui-rich-text__tool"
        :class="{ 'is-active': active.bold }"
        title="加粗"
        @mousedown.prevent
        @click="exec('bold')"
      >
        <Bold :size="14" />
      </button>
      <button
        type="button"
        class="ui-rich-text__tool"
        :class="{ 'is-active': active.italic }"
        title="斜体"
        @mousedown.prevent
        @click="exec('italic')"
      >
        <Italic :size="14" />
      </button>
      <button
        type="button"
        class="ui-rich-text__tool"
        :class="{ 'is-active': active.strikeThrough }"
        title="删除线"
        @mousedown.prevent
        @click="exec('strikeThrough')"
      >
        <Strikethrough :size="14" />
      </button>
      <span class="ui-rich-text__sep" />
      <button
        type="button"
        class="ui-rich-text__tool"
        :class="{ 'is-active': active.heading }"
        title="标题"
        @mousedown.prevent
        @click="toggleBlock('h2')"
      >
        <Heading2 :size="14" />
      </button>
      <button
        type="button"
        class="ui-rich-text__tool"
        :class="{ 'is-active': active.quote }"
        title="引用"
        @mousedown.prevent
        @click="toggleBlock('blockquote')"
      >
        <Quote :size="14" />
      </button>
      <button
        type="button"
        class="ui-rich-text__tool"
        :class="{ 'is-active': active.insertUnorderedList }"
        title="无序列表"
        @mousedown.prevent
        @click="exec('insertUnorderedList')"
      >
        <List :size="14" />
      </button>
      <button
        type="button"
        class="ui-rich-text__tool"
        :class="{ 'is-active': active.insertOrderedList }"
        title="有序列表"
        @mousedown.prevent
        @click="exec('insertOrderedList')"
      >
        <ListOrdered :size="14" />
      </button>
      <span class="ui-rich-text__sep" />
      <button
        type="button"
        class="ui-rich-text__tool"
        title="行内代码"
        @mousedown.prevent
        @click="insertCode"
      >
        <Code :size="14" />
      </button>
      <button
        type="button"
        class="ui-rich-text__tool"
        title="链接"
        @mousedown.prevent
        @click="insertLink"
      >
        <Link2 :size="14" />
      </button>
      <button
        type="button"
        class="ui-rich-text__tool"
        title="清除格式"
        @mousedown.prevent
        @click="exec('removeFormat')"
      >
        <Eraser :size="14" />
      </button>
    </div>

    <div
      ref="editor"
      class="ui-rich-text__body"
      :class="{ 'is-empty': empty }"
      :contenteditable="!disabled"
      :data-placeholder="placeholder"
      spellcheck="false"
      @input="emitChange"
      @blur="emitChange"
    />
  </div>
</template>

<style scoped>
.ui-rich-text {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  transition: border-color 150ms ease;
}

.ui-rich-text:focus-within {
  border-color: var(--accent);
}

.ui-rich-text__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  padding: 4px 6px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.ui-rich-text__tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ui-rich-text__tool:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.ui-rich-text__tool.is-active {
  background: var(--surface-active);
  color: var(--text);
}

.ui-rich-text__sep {
  width: 1px;
  height: 14px;
  margin: 0 4px;
  background: var(--border);
}

.ui-rich-text__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px;
  color: var(--text);
  font-size: 13px;
  line-height: 1.7;
  word-break: break-word;
  outline: none;
}

.ui-rich-text__body.is-empty::before {
  content: attr(data-placeholder);
  color: var(--text-subtle);
  pointer-events: none;
}

.ui-rich-text__body :deep(p) {
  margin: 0 0 8px;
}

.ui-rich-text__body :deep(p:last-child) {
  margin-bottom: 0;
}

.ui-rich-text__body :deep(h1),
.ui-rich-text__body :deep(h2),
.ui-rich-text__body :deep(h3) {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
}

.ui-rich-text__body :deep(ul),
.ui-rich-text__body :deep(ol) {
  margin: 0 0 8px;
  padding-left: 22px;
}

.ui-rich-text__body :deep(blockquote) {
  margin: 0 0 8px;
  padding: 2px 10px;
  border-left: 2px solid var(--border-strong);
  color: var(--text-muted);
}

.ui-rich-text__body :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--code-bg);
  font-family: var(--font-mono);
  font-size: 12px;
}

.ui-rich-text__body :deep(pre) {
  margin: 0 0 8px;
  padding: 8px 10px;
  overflow-x: auto;
  border-radius: 4px;
  background: var(--code-bg);
  font-family: var(--font-mono);
  font-size: 12px;
}

.ui-rich-text__body :deep(pre code) {
  padding: 0;
  background: transparent;
}

.ui-rich-text__body :deep(a) {
  color: var(--accent);
}

@media (prefers-reduced-motion: reduce) {
  .ui-rich-text,
  .ui-rich-text__tool {
    transition: none;
  }
}
</style>
