import { ref } from 'vue'
import {
  Baseline,
  Bold,
  ClipboardPaste,
  Code,
  Copy,
  Eraser,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  Palette,
  Pipette,
  Quote,
  Redo2,
  Scissors,
  SquareCode,
  Strikethrough,
  Table,
  TextSelect,
  Undo2,
} from 'lucide-vue-next'
import { SEPARATOR, type UiMenuEntry } from '../components/ui/contextMenu'
import { writeClipboard } from './clipboard'
import { applyTextColor, type TextColorProp } from './markdownColor'
import {
  applyTableAction,
  applyTextFormat,
  selectionInTable,
  type TableAction,
  type TextFormatAction,
} from './markdownFormat'

/**
 * 全局右键拦截：
 * 1. 全局只保留一套受控菜单——浏览器原生右键菜单在任何地方都不再弹出（终端画布、目录树、
 *    对话框、顶栏导航、面板背景等原本会弹原生菜单的区域，现在要么有各自的菜单，要么静默）；
 * 2. 右键落在文本输入控件（input / textarea / contenteditable）上时，弹出编辑菜单
 *    （撤销 / 重做 / 剪切 / 复制 / 粘贴 / 全选）。
 * 全站无例外：Monaco 编辑器自带的右键菜单也已关掉（`contextmenu: false`），改用同一套
 * UiContextMenu（见 utils/monacoMenu.ts）。
 */

/** 右键落在文本输入控件上时的编辑菜单 */
export interface TextEditMenuState {
  x: number
  y: number
  /** 右键那一刻的选中文本（菜单打开后选区可能已经丢了，先记下来） */
  selection: string
  readOnly: boolean
  /** 可编辑的 Markdown 预览区：额外提供常用格式与文字颜色 / 背景颜色 */
  markdownEditable: boolean
  /** 右键时选区 / 光标在表格里：额外提供表格增删行列 */
  inTable: boolean
  /** 当前页面（文档页）追加的菜单项，接在编辑项后面 */
  extra: TextEditMenuExtra | null
}

/** 其它页面往全局编辑菜单里追加的条目（与编辑项共用一个菜单，不再叠第二套） */
export interface TextEditMenuExtra {
  items: UiMenuEntry[]
  /** 处理追加条目的点击；返回 true 表示已处理 */
  run: (key: string) => boolean
}

export type TextEditAction = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'

/** 全局编辑菜单状态；null = 未打开 */
export const textEditMenu = ref<TextEditMenuState | null>(null)

/** 最近一次被右键的输入控件 */
let activeControl: HTMLElement | null = null
/** 颜色类菜单项点下去时菜单已经关了，单独留一份控件与选区 */
let colorControl: HTMLElement | null = null
let savedRange: Range | null = null

/** 当前页面提供的追加条目（目前只有文档页） */
let extraProvider: (() => TextEditMenuExtra) | null = null

/** 注册追加条目提供方；返回注销函数（页面卸载时调） */
export function registerTextEditMenuExtra(provider: () => TextEditMenuExtra): () => void {
  extraProvider = provider
  return () => {
    if (extraProvider === provider) extraProvider = null
  }
}

/** 颜色菜单的预选色板（文字色偏深、底色调浅，浅色 / 深色主题下都能看清） */
const TEXT_COLOR_PRESETS = [
  { label: '红色', value: '#e11d48' },
  { label: '橙色', value: '#ea580c' },
  { label: '黄色', value: '#ca8a04' },
  { label: '绿色', value: '#16a34a' },
  { label: '青色', value: '#0891b2' },
  { label: '蓝色', value: '#2563eb' },
  { label: '紫色', value: '#7c3aed' },
  { label: '粉色', value: '#db2777' },
  { label: '黑色', value: '#111827' },
  { label: '灰色', value: '#64748b' },
]

const BACKGROUND_COLOR_PRESETS = [
  { label: '淡红', value: '#fee2e2' },
  { label: '淡橙', value: '#ffedd5' },
  { label: '淡黄', value: '#fef9c3' },
  { label: '淡绿', value: '#dcfce7' },
  { label: '淡青', value: '#cffafe' },
  { label: '淡蓝', value: '#dbeafe' },
  { label: '淡紫', value: '#ede9fe' },
  { label: '淡粉', value: '#fce7f3' },
  { label: '浅灰', value: '#e2e8f0' },
]

/** 子菜单：预选颜色 + 自定义颜色；key 前缀标明是文字色还是底色 */
function colorMenuItems(
  prefix: 'color' | 'bg',
  presets: { label: string; value: string }[],
): UiMenuEntry[] {
  return [
    ...presets.map((preset) => ({
      key: `${prefix}:${preset.value}`,
      label: preset.label,
      swatch: preset.value,
    })),
    SEPARATOR,
    { key: `${prefix}:custom`, label: '自定义颜色…', icon: Pipette },
  ]
}

/** 「样式」子菜单：常用行内 / 块级格式，key 统一用 fmt: 前缀 */
function formatMenuItems(inTable: boolean): UiMenuEntry[] {
  return [
    { key: 'fmt:bold', label: '粗体', icon: Bold },
    { key: 'fmt:italic', label: '斜体', icon: Italic },
    { key: 'fmt:strike', label: '删除线', icon: Strikethrough },
    { key: 'fmt:code', label: '行内代码', icon: Code },
    SEPARATOR,
    { key: 'fmt:h1', label: '标题 1', icon: Heading1 },
    { key: 'fmt:h2', label: '标题 2', icon: Heading2 },
    { key: 'fmt:h3', label: '标题 3', icon: Heading3 },
    { key: 'fmt:quote', label: '引用', icon: Quote },
    SEPARATOR,
    { key: 'fmt:ul', label: '无序列表', icon: List },
    { key: 'fmt:ol', label: '有序列表', icon: ListOrdered },
    { key: 'fmt:pre', label: '代码块', icon: SquareCode },
    // 光标已经在表格里时不再插新表格，改用下面的「表格」子菜单做增删行列
    { key: 'fmt:table', label: '表格', icon: Table, disabled: inTable },
    SEPARATOR,
    { key: 'fmt:clear', label: '清除格式', icon: Eraser },
  ]
}

/** 「表格」子菜单：只在光标位于表格里时出现（增行 / 增列用悬停时的加号按钮更顺手） */
const TABLE_MENU_ITEMS: UiMenuEntry[] = [
  { key: 'tbl:del-row', label: '删除一行' },
  { key: 'tbl:del-col', label: '删除一列' },
]

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'range',
  'color',
  'file',
  'image',
  'hidden',
])

function isTextInput(el: HTMLElement): el is HTMLInputElement | HTMLTextAreaElement {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
}

/** 向上找到最近的文本输入控件 */
function textControlOf(target: EventTarget | null): HTMLElement | null {
  let el: HTMLElement | null = target instanceof HTMLElement ? target : null
  while (el) {
    if (el instanceof HTMLInputElement) {
      return NON_TEXT_INPUT_TYPES.has(el.type) ? null : el
    }
    if (el instanceof HTMLTextAreaElement) return el
    if (el.isContentEditable) return el
    el = el.parentElement
  }
  return null
}

function selectionOf(control: HTMLElement): string {
  if (isTextInput(control)) {
    const start = control.selectionStart ?? 0
    const end = control.selectionEnd ?? 0
    return start === end ? '' : control.value.slice(start, end)
  }
  return window.getSelection()?.toString() ?? ''
}

function handleContextMenu(event: MouseEvent): void {
  // 一律不再弹浏览器原生菜单
  event.preventDefault()

  const control = textControlOf(event.target)
  // 两处自绘编辑器的隐藏输入框不算输入框：
  // - xterm 的：xterm 的 rightClickHandler 会把它连同 20x20 尺寸挪到光标下；
  // - Monaco 的 `.inputarea`：编辑器自己有右键菜单（见 utils/monacoMenu.ts）。
  // 不排除的话，在它们上面右键会弹出编辑菜单，与各自的菜单叠在一起。
  if (!control || control.closest('.xterm') || control.closest('.monaco-editor')) {
    activeControl = null
    textEditMenu.value = null
    return
  }
  activeControl = control
  colorControl = control
  savedRange = savedSelection(control)
  const markdownEditable = Boolean(control.closest('.doc-preview__body.is-editable'))
  textEditMenu.value = {
    x: event.clientX,
    y: event.clientY,
    selection: selectionOf(control),
    readOnly: isTextInput(control) ? control.readOnly : false,
    markdownEditable,
    inTable: markdownEditable && selectionInTable(control),
    extra: markdownEditable ? (extraProvider?.() ?? null) : null,
  }
}

/** 记下右键时 contenteditable 里的选区：上色时要先把它恢复回去（菜单关闭会丢选区） */
function savedSelection(control: HTMLElement): Range | null {
  if (!control.isContentEditable) return null
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!control.contains(range.commonAncestorContainer)) return null
  return range.cloneRange()
}

export function closeTextEditMenu(): void {
  textEditMenu.value = null
  activeControl = null
}

/** 编辑菜单条目；空选区时剪切/复制置灰，只读控件时写入类动作置灰 */
export function textEditMenuItems(state: TextEditMenuState): UiMenuEntry[] {
  const hasSelection = state.selection.length > 0
  const items: UiMenuEntry[] = [
    { key: 'undo', label: '撤销', icon: Undo2, disabled: state.readOnly },
    { key: 'redo', label: '重做', icon: Redo2, disabled: state.readOnly },
    SEPARATOR,
    { key: 'cut', label: '剪切', icon: Scissors, disabled: state.readOnly || !hasSelection },
    { key: 'copy', label: '复制', icon: Copy, disabled: !hasSelection },
    { key: 'paste', label: '粘贴', icon: ClipboardPaste, disabled: state.readOnly },
    { key: 'selectAll', label: '全选', icon: TextSelect },
  ]
  if (!state.markdownEditable) return items

  // 颜色是给选中的文字上色，没选中就没有可点的
  const disabled = state.readOnly || !hasSelection
  items.push(
    SEPARATOR,
    {
      key: 'format',
      label: '样式',
      icon: Palette,
      disabled: state.readOnly,
      children: formatMenuItems(state.inTable),
    },
    {
      key: 'text-color',
      label: '文字颜色',
      icon: Baseline,
      disabled,
      children: colorMenuItems('color', TEXT_COLOR_PRESETS),
    },
    {
      key: 'text-background',
      label: '背景颜色',
      icon: Highlighter,
      disabled,
      children: colorMenuItems('bg', BACKGROUND_COLOR_PRESETS),
    },
  )

  if (state.inTable) {
    items.push({
      key: 'table',
      label: '表格',
      icon: Table,
      disabled: state.readOnly,
      children: TABLE_MENU_ITEMS,
    })
  }

  // 页面追加的条目（文档页：复制全文 / 预览模式 / 编辑模式 / 固定页宽）接在最后
  if (state.extra?.items.length) items.push(SEPARATOR, ...state.extra.items)
  return items
}

/** 执行追加条目的点击；返回是否已处理 */
export function runTextEditMenuExtra(key: string): boolean {
  return textEditMenu.value?.extra?.run(key) ?? false
}

/**
 * 在右键时记下的选区上执行改动，并派发 input 让所见即所得编辑区（DocPreview）回写 Markdown。
 * 菜单点下去时菜单已关闭、选区也已丢失，所以先恢复控件与选区。
 */
function withSavedSelection(change: (control: HTMLElement) => boolean): boolean {
  const control = colorControl
  if (!control || !control.isContentEditable) return false

  control.focus({ preventScroll: true })
  const selection = window.getSelection()
  if (selection && savedRange) {
    selection.removeAllRanges()
    selection.addRange(savedRange)
  }
  if (!change(control)) return false

  control.dispatchEvent(new Event('input', { bubbles: true }))
  if (selection?.rangeCount) savedRange = selection.getRangeAt(0).cloneRange()
  return true
}

/** 给右键时选中的文字上色（文字色 / 底色） */
export function applyTextEditColor(prop: TextColorProp, value: string): boolean {
  return withSavedSelection((control) => applyTextColor(control, prop, value))
}

/** 对右键时的选区（或光标所在块）应用一个常用格式 */
export function applyTextEditFormat(action: TextFormatAction): boolean {
  return withSavedSelection((control) => applyTextFormat(control, action))
}

/** 对右键时所在的行 / 列做表格增删 */
export function applyTextEditTable(action: TableAction): boolean {
  return withSavedSelection((control) => applyTableAction(control, action))
}

/** 用剪贴板内容替换控件选区，并触发 input 让 v-model 同步 */
function insertIntoControl(control: HTMLElement, text: string): void {
  if (isTextInput(control)) {
    const start = control.selectionStart ?? control.value.length
    const end = control.selectionEnd ?? control.value.length
    control.setRangeText(text, start, end, 'preserve')
    control.selectionStart = control.selectionEnd = start + text.length
    control.dispatchEvent(new Event('input', { bubbles: true }))
    return
  }
  document.execCommand('insertText', false, text)
}

/** 执行编辑菜单动作；菜单条目点击时焦点仍在输入控件上（菜单拦了 mousedown 默认行为） */
export function runTextEditAction(action: TextEditAction): void {
  const control = activeControl
  if (!control) return
  control.focus()
  const selection = textEditMenu.value?.selection ?? ''

  if (action === 'copy') {
    void writeClipboard(selection)
    return
  }
  if (action === 'cut') {
    if (document.execCommand('cut')) return
    // execCommand 的 cut 不可用时手动复制并删掉选区
    void writeClipboard(selection)
    if (isTextInput(control)) insertIntoControl(control, '')
    else document.execCommand('delete')
    return
  }
  if (action === 'paste') {
    if (document.execCommand('paste')) return
    // 页面里 execCommand('paste') 基本被浏览器禁掉，退回异步读剪贴板
    void (async () => {
      try {
        const text = await navigator.clipboard.readText()
        if (text) insertIntoControl(control, text)
      } catch {
        // 无剪贴板权限：忽略
      }
    })()
    return
  }
  if (action === 'selectAll') {
    if (isTextInput(control)) control.select()
    else document.execCommand('selectAll')
    return
  }
  // undo / redo
  document.execCommand(action)
}

/** 在应用启动时调用一次 */
export function installGlobalContextMenu(): void {
  window.addEventListener('contextmenu', handleContextMenu, true)
}
