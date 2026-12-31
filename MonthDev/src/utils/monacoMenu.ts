import type * as Monaco from 'monaco-editor'
import {
  ClipboardPaste,
  Command,
  Copy,
  ExternalLink,
  FolderOpen,
  Quote,
  Redo2,
  Scissors,
  TextSelect,
  Undo2,
  WandSparkles,
} from 'lucide-vue-next'
import { SEPARATOR, type UiMenuEntry } from '../components/ui/contextMenu'

/**
 * Monaco 编辑器（MonacoEditor / DiffEditor）的右键菜单条目。
 * Monaco 自带的右键菜单被关掉了（`contextmenu: false`），换成与全站一致的 UiContextMenu，
 * 否则文件编辑框里会弹出一套长得不一样的菜单，还会叠在统一菜单上面。
 */

/** 只有 MonacoEditor 才知道的额外条目（对应各自注册的 editor action id） */
export interface MonacoMenuExtras {
  /** 选中内容可「添加到引用」 */
  referenceable?: boolean
  /** HTML 文件可「在浏览器中打开」 */
  htmlFile?: boolean
  /** 「显示在资源管理器」的文案，不传则不提供该项 */
  revealLabel?: string
}

/** 菜单 key → Monaco action id（`editor.trigger` 用） */
const ACTION_IDS: Record<string, string> = {
  undo: 'undo',
  redo: 'redo',
  cut: 'editor.action.clipboardCutAction',
  copy: 'editor.action.clipboardCopyAction',
  paste: 'editor.action.clipboardPasteAction',
  selectAll: 'editor.action.selectAll',
  format: 'editor.action.formatDocument',
  commandPalette: 'editor.action.quickCommand',
  addReference: 'monthdev.addReference',
  openInBrowser: 'monthdev.openInBrowser',
  revealInExplorer: 'monthdev.revealInExplorer',
}

export function monacoMenuItems(
  instance: Monaco.editor.ICodeEditor,
  readOnly: boolean,
  extras: MonacoMenuExtras = {},
): UiMenuEntry[] {
  const selection = instance.getSelection()
  const hasSelection = Boolean(selection && !selection.isEmpty())

  const items: UiMenuEntry[] = [
    { key: 'undo', label: '撤销', icon: Undo2, disabled: readOnly },
    { key: 'redo', label: '重做', icon: Redo2, disabled: readOnly },
    SEPARATOR,
    { key: 'cut', label: '剪切', icon: Scissors, disabled: readOnly || !hasSelection },
    { key: 'copy', label: '复制', icon: Copy, disabled: !hasSelection },
    { key: 'paste', label: '粘贴', icon: ClipboardPaste, disabled: readOnly },
    SEPARATOR,
    { key: 'selectAll', label: '全选', icon: TextSelect },
    { key: 'format', label: '格式化文档', icon: WandSparkles, disabled: readOnly },
  ]

  const tail: UiMenuEntry[] = []
  if (extras.referenceable) tail.push({ key: 'addReference', label: '添加到引用', icon: Quote })
  if (extras.htmlFile) tail.push({ key: 'openInBrowser', label: '在浏览器中打开', icon: ExternalLink })
  if (extras.revealLabel) tail.push({ key: 'revealInExplorer', label: extras.revealLabel, icon: FolderOpen })
  tail.push({ key: 'commandPalette', label: '命令面板', icon: Command })

  return [...items, SEPARATOR, ...tail]
}

/** 右键时把光标挪到点击位置（点在选区里则保持选区不动，与 Monaco 自带行为一致） */
export function placeCursorAtPointer(instance: Monaco.editor.ICodeEditor, event: MouseEvent): void {
  const position = instance.getTargetAtClientPoint(event.clientX, event.clientY)?.position
  if (!position) return
  const selections = instance.getSelections() ?? []
  if (selections.some((selection) => selection.containsPosition(position))) return
  instance.setPosition(position)
}

export function runMonacoMenuAction(instance: Monaco.editor.ICodeEditor, key: string): void {
  const actionId = ACTION_IDS[key]
  if (!actionId) return
  // 点菜单会让编辑器失焦，先还焦点再触发动作
  instance.focus()
  instance.trigger('monthdev-menu', actionId, null)
}
