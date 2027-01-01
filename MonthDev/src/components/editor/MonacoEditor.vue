<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as monaco from '../../utils/monaco'
import { getMonacoTheme } from '../../utils/monaco'
import { isDark } from '../../utils/theme'
import { isHtmlFile } from '../../utils/language'
import { revealLabel } from '../../utils/platform'
import UiContextMenu from '../ui/UiContextMenu.vue'
import type { UiMenuEntry } from '../ui/contextMenu'
import { monacoMenuItems, placeCursorAtPointer, runMonacoMenuAction } from '../../utils/monacoMenu'

interface SelectionPayload {
  path: string
  startLine: number
  endLine: number
  content: string
}

interface CursorPayload {
  line: number
  column: number
  tabSize: number
  insertSpaces: boolean
  selectionLines: number
  selectedChars: number
}

const props = defineProps<{
  path: string
  language: string
  modelValue: string
  scope?: string
  readOnly?: boolean
  /** 是否启用选中代码后浮现“引用”按钮 */
  quotable?: boolean
  /** 是否在右键菜单中提供“添加到引用” */
  referenceable?: boolean
  /** 是否显示右侧缩略图，默认显示；只读阅读场景可以关掉 */
  minimap?: boolean
  /** 折叠箭头常驻显示，默认悬停时才显示 */
  foldingAlways?: boolean
  /** 打开文件后要定位到的行（AI 的 open_file）：seq 变化即重新滚动 */
  revealTarget?: { path: string; line: number; endLine: number | null; seq: number } | null
  /** 仍然打开的标签路径：这些文件的模型保留（切回去不丢撤销栈），其他的及时释放 */
  retainPaths?: string[]
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'save'): void
  (e: 'open-in-browser', path: string): void
  (e: 'reveal-in-explorer', path: string): void
  (e: 'quote-selection', payload: SelectionPayload): void
  (e: 'add-reference', path: string): void
  (e: 'cursor-change', payload: CursorPayload): void
}>()

const container = ref<HTMLDivElement | null>(null)
/** 右键菜单（Monaco 自带的被关掉了，统一用 UiContextMenu） */
const menu = ref<{ x: number; y: number } | null>(null)
const menuItems = ref<UiMenuEntry[]>([])
const quoteVisible = ref(false)
const quotePosition = ref({ left: 0, top: 0 })
const models = new Map<string, monaco.editor.ITextModel>()
let editor: monaco.editor.IStandaloneCodeEditor | null = null
let htmlPreviewKey: monaco.editor.IContextKey<boolean> | null = null
let editorSubs: monaco.IDisposable[] = []
let quoteTimer: number | undefined
let quoteAnchor: SelectionPayload | null = null
let pointerDown = false
/** 已处理过的定位行序号，避免重复滚动 */
let appliedRevealSeq = 0

/** 选中结束后停顿多久再显示引用按钮 */
const QUOTE_DELAY = 300
/** 引用按钮尺寸，用于贴近编辑器边缘时调整位置 */
const QUOTE_BUTTON_WIDTH = 44
const QUOTE_BUTTON_HEIGHT = 22

function currentSelection(): SelectionPayload | null {
  const model = editor?.getModel()
  const selection = editor?.getSelection()
  if (!model || !selection || selection.isEmpty()) return null
  const content = model.getValueInRange(selection)
  if (!content) return null
  return {
    path: props.path,
    startLine: selection.startLineNumber,
    endLine: selection.endLineNumber,
    content,
  }
}

function clearQuoteTimer() {
  if (quoteTimer !== undefined) {
    window.clearTimeout(quoteTimer)
    quoteTimer = undefined
  }
}

function hideQuoteButton() {
  clearQuoteTimer()
  quoteAnchor = null
  quoteVisible.value = false
}

function updateQuotePosition() {
  if (!editor || !quoteAnchor) {
    quoteVisible.value = false
    return
  }
  const selection = editor.getSelection()
  if (!selection || selection.isEmpty()) {
    quoteVisible.value = false
    quoteAnchor = null
    return
  }
  const end = selection.getEndPosition()
  const visible = editor.getScrolledVisiblePosition(end)
  if (!visible) {
    quoteVisible.value = false
    return
  }
  const layout = editor.getLayoutInfo()
  let left = visible.left + 6
  let top = visible.top + (visible.height - QUOTE_BUTTON_HEIGHT) / 2
  // 光标右侧空间不足时，把按钮放到选区末尾下一行
  if (left + QUOTE_BUTTON_WIDTH > layout.width - 4) {
    left = Math.max(4, layout.width - QUOTE_BUTTON_WIDTH - 4)
    top = visible.top + visible.height + 4
  }
  // 底部空间不足时翻到光标上方
  if (top + QUOTE_BUTTON_HEIGHT > layout.height - 4) {
    top = Math.max(4, visible.top - QUOTE_BUTTON_HEIGHT - 4)
  }
  quotePosition.value = { left, top }
  quoteVisible.value = true
}

/** 选区停顿后，在光标后方显示引用按钮 */
function scheduleQuoteButton() {
  clearQuoteTimer()
  quoteVisible.value = false
  quoteAnchor = null
  if (!props.quotable || pointerDown) return
  const payload = currentSelection()
  if (!payload) return
  quoteTimer = window.setTimeout(() => {
    quoteTimer = undefined
    quoteAnchor = payload
    updateQuotePosition()
  }, QUOTE_DELAY)
}

function quoteSelection() {
  const payload = quoteAnchor
  hideQuoteButton()
  if (payload) emit('quote-selection', payload)
}

function emitCursor() {
  const position = editor?.getPosition()
  const model = editor?.getModel()
  if (!position || !model) return
  const options = model.getOptions()
  const selection = editor?.getSelection()
  let selectionLines = 0
  let selectedChars = 0
  if (selection && !selection.isEmpty()) {
    selectionLines = selection.endLineNumber - selection.startLineNumber + 1
    selectedChars = model.getValueInRange(selection).length
  }
  emit('cursor-change', {
    line: position.lineNumber,
    column: position.column,
    tabSize: options.tabSize,
    insertSpaces: options.insertSpaces,
    selectionLines,
    selectedChars,
  })
}

function resolveModel(path: string, value: string, language: string) {
  const cached = models.get(path)
  if (cached) return cached

  const uri = monaco.Uri.parse(`inmemory://model/${props.scope ? `${props.scope}/` : ''}${path}`)
  const model = monaco.editor.createModel(value, language, uri)
  models.set(path, model)
  return model
}

/** 释放不再需要的模型：只留当前文件与仍打开的标签，避免开过的文件一直占着模型（及其文本） */
function disposeUnusedModels() {
  const keep = new Set(props.retainPaths ?? [])
  keep.add(props.path)
  const current = editor?.getModel() ?? null
  for (const [path, model] of [...models]) {
    if (keep.has(path) || model === current) continue
    models.delete(path)
    model.dispose()
  }
}

onMounted(() => {
  if (!container.value) return

  editor = monaco.editor.create(container.value, {
    model: resolveModel(props.path, props.modelValue, props.language),
    theme: getMonacoTheme(),
    readOnly: props.readOnly ?? false,
    automaticLayout: true,
    // 右键菜单用全站统一的 UiContextMenu，不用 Monaco 自带的
    contextmenu: false,
    fontSize: 13,
    lineHeight: 21,
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    tabSize: 2,
    guides: {
      indentation: true,
      highlightActiveIndentation: true,
      bracketPairs: true,
    },
    minimap: {
      enabled: props.minimap ?? true,
      size: 'proportional',
      showSlider: 'mouseover',
    },
    showFoldingControls: props.foldingAlways ? 'always' : 'mouseover',
    scrollBeyondLastLine: false,
    padding: { top: 12 },
  })

  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => emit('save'))

  htmlPreviewKey = editor.createContextKey('monthdevHtmlFile', isHtmlFile(props.path))
  if (props.referenceable) {
    editor.addAction({
      id: 'monthdev.addReference',
      label: '添加到引用',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 0,
      run: () => emit('add-reference', props.path),
    })
  }
  editor.addAction({
    id: 'monthdev.openInBrowser',
    label: '在浏览器中打开',
    precondition: 'monthdevHtmlFile',
    contextMenuGroupId: 'navigation',
    contextMenuOrder: 1,
    run: () => emit('open-in-browser', props.path),
  })

  editor.addAction({
    id: 'monthdev.revealInExplorer',
    label: revealLabel(),
    contextMenuGroupId: 'navigation',
    contextMenuOrder: 2,
    run: () => emit('reveal-in-explorer', props.path),
  })

  editor.onDidChangeModelContent(() => {
    const value = editor?.getValue() ?? ''
    if (value !== props.modelValue) emit('update:modelValue', value)
  })

  emitCursor()

  editorSubs = [
    editor.onDidChangeCursorSelection(() => {
      emitCursor()
      scheduleQuoteButton()
    }),
    editor.onMouseDown(() => {
      pointerDown = true
      hideQuoteButton()
    }),
    editor.onMouseUp(() => {
      pointerDown = false
      scheduleQuoteButton()
    }),
    editor.onDidScrollChange(() => {
      if (quoteAnchor) updateQuotePosition()
    }),
    editor.onDidLayoutChange(() => {
      if (quoteAnchor) updateQuotePosition()
    }),
    editor.onDidBlurEditorWidget(() => hideQuoteButton()),
  ]
})

watch(
  () => props.path,
  (path) => {
    if (!editor) return
    hideQuoteButton()
    htmlPreviewKey?.set(isHtmlFile(path))
    editor.setModel(resolveModel(path, props.modelValue, props.language))
    disposeUnusedModels()
    emitCursor()
    void nextTick(applyReveal)
  },
)

/** 滚动到 revealTarget 指定的行（AI 打开文件 / 跳到某行） */
function applyReveal() {
  const target = props.revealTarget
  const model = editor?.getModel()
  if (!editor || !target || !model) return
  if (target.path !== props.path || target.seq === appliedRevealSeq) return
  const lineCount = model.getLineCount()
  const line = Math.min(Math.max(1, target.line), lineCount)
  const requestedEnd = target.endLine ?? line
  const endLine = Math.min(Math.max(line, requestedEnd), lineCount)
  editor.setSelection(
    new monaco.Selection(line, 1, endLine, model.getLineMaxColumn(endLine)),
  )
  editor.revealLineInCenter(line)
  appliedRevealSeq = target.seq
}

watch(
  () => props.revealTarget,
  () => {
    void nextTick(applyReveal)
  },
  { deep: true },
)

watch(
  () => props.modelValue,
  (value) => {
    const model = editor?.getModel()
    if (model && model.getValue() !== value) model.setValue(value)
  },
)

// 标签关闭后父组件会更新保留列表，这里跟着把模型释放掉
watch(
  () => props.retainPaths,
  () => disposeUnusedModels(),
)

watch(
  () => props.language,
  (language) => {
    const model = editor?.getModel()
    if (model) monaco.editor.setModelLanguage(model, language)
  },
)

watch(isDark, () => monaco.editor.setTheme(getMonacoTheme()))

watch(
  () => props.readOnly,
  (readOnly) => editor?.updateOptions({ readOnly: readOnly ?? false }),
)

function openEditorMenu(event: MouseEvent) {
  if (!editor) return
  hideQuoteButton()
  placeCursorAtPointer(editor, event)
  menuItems.value = monacoMenuItems(editor, props.readOnly ?? false, {
    referenceable: props.referenceable,
    htmlFile: isHtmlFile(props.path),
    revealLabel: revealLabel(),
  })
  menu.value = { x: event.clientX, y: event.clientY }
}

function handleMenuSelect(key: string) {
  if (editor) runMonacoMenuAction(editor, key)
}

function insertSnippet(text: string) {
  if (!editor) return

  const selection = editor.getSelection()
  if (!selection) return

  editor.executeEdits('insert-snippet', [
    { range: selection, text, forceMoveMarkers: true },
  ])
  editor.focus()
}

function foldAll() {
  editor?.trigger('monthdev', 'editor.foldAll', null)
}

function unfoldAll() {
  editor?.trigger('monthdev', 'editor.unfoldAll', null)
}

defineExpose({ insertSnippet, foldAll, unfoldAll })

onBeforeUnmount(() => {
  hideQuoteButton()
  editorSubs.forEach((sub) => sub.dispose())
  editorSubs = []
  editor?.dispose()
  editor = null
  htmlPreviewKey = null
  models.forEach((model) => model.dispose())
  models.clear()
})
</script>

<template>
  <div class="monaco-editor-wrap" @contextmenu.prevent.stop="openEditorMenu">
    <div ref="container" class="monaco-editor" />
    <button
      v-if="quotable && quoteVisible"
      type="button"
      class="monaco-editor__quote"
      :style="{ left: `${quotePosition.left}px`, top: `${quotePosition.top}px` }"
      @mousedown.prevent
      @click="quoteSelection"
    >
      引用
    </button>
    <UiContextMenu
      :visible="Boolean(menu)"
      :x="menu?.x ?? 0"
      :y="menu?.y ?? 0"
      :items="menuItems"
      @select="handleMenuSelect"
      @close="menu = null"
    />
  </div>
</template>

<style scoped>
.monaco-editor-wrap {
  position: relative;
  display: flex;
  flex: 1;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.monaco-editor {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

/* 选中代码停顿后浮现于光标后方的小按钮 */
.monaco-editor__quote {
  position: absolute;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 11.5px;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 2px 6px rgb(0 0 0 / 12%);
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.monaco-editor__quote:hover {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}
</style>
