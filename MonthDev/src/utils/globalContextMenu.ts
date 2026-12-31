import { ref } from 'vue'
import { ClipboardPaste, Copy, Redo2, Scissors, TextSelect, Undo2 } from 'lucide-vue-next'
import { SEPARATOR, type UiMenuEntry } from '../components/ui/contextMenu'

/**
 * 全局右键拦截：
 * 1. 全局只保留一套受控菜单——浏览器原生右键菜单在任何地方都不再弹出（终端画布、目录树、
 *    对话框、顶栏导航、面板背景等原本会弹原生菜单的区域，现在要么有各自的菜单，要么静默）；
 * 2. 右键落在文本输入控件（input / textarea / contenteditable）上时，弹出编辑菜单
 *    （撤销 / 重做 / 剪切 / 复制 / 粘贴 / 全选）。
 * 唯一不接管的是 Monaco 编辑器：它自带一整套右键菜单（导航、改所有匹配、命令面板…）。
 */

/** 右键落在文本输入控件上时的编辑菜单 */
export interface TextEditMenuState {
  x: number
  y: number
  /** 右键那一刻的选中文本（菜单打开后选区可能已经丢了，先记下来） */
  selection: string
  readOnly: boolean
}

export type TextEditAction = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll'

/** 全局编辑菜单状态；null = 未打开 */
export const textEditMenu = ref<TextEditMenuState | null>(null)

/** 最近一次被右键的输入控件 */
let activeControl: HTMLElement | null = null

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
  // Monaco 自带右键菜单，放行
  if (event.target instanceof Element && event.target.closest('.monaco-editor')) return
  // 其余地方一律不再弹浏览器原生菜单
  event.preventDefault()

  const control = textControlOf(event.target)
  // xterm 自带的隐藏输入框（右键后会被连同 20x20 尺寸挪到光标下）不算输入框，
  // 否则第二次右键终端时会变成编辑菜单，而不是终端自己的菜单
  if (!control || control.closest('.xterm')) {
    activeControl = null
    textEditMenu.value = null
    return
  }
  activeControl = control
  textEditMenu.value = {
    x: event.clientX,
    y: event.clientY,
    selection: selectionOf(control),
    readOnly: isTextInput(control) ? control.readOnly : false,
  }
}

export function closeTextEditMenu(): void {
  textEditMenu.value = null
  activeControl = null
}

/** 编辑菜单条目；空选区时剪切/复制置灰，只读控件时写入类动作置灰 */
export function textEditMenuItems(state: TextEditMenuState): UiMenuEntry[] {
  const hasSelection = state.selection.length > 0
  return [
    { key: 'undo', label: '撤销', icon: Undo2, disabled: state.readOnly },
    { key: 'redo', label: '重做', icon: Redo2, disabled: state.readOnly },
    SEPARATOR,
    { key: 'cut', label: '剪切', icon: Scissors, disabled: state.readOnly || !hasSelection },
    { key: 'copy', label: '复制', icon: Copy, disabled: !hasSelection },
    { key: 'paste', label: '粘贴', icon: ClipboardPaste, disabled: state.readOnly },
    { key: 'selectAll', label: '全选', icon: TextSelect },
  ]
}

async function writeClipboard(text: string): Promise<void> {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    // 非安全上下文 / 无权限：退回 execCommand
  }
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  document.execCommand('copy')
  area.remove()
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
