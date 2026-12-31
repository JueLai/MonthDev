import { Copy, FileText } from 'lucide-vue-next'
import { SEPARATOR, type UiMenuEntry } from '../components/ui/contextMenu'
import { writeClipboard } from './clipboard'

/**
 * Markdown / 纯文本预览区的右键菜单复制条目（文档 tab 与代码 tab 共用）。
 * 预览区是渲染出来的 DOM，不是输入控件，全局编辑菜单（只认 input / textarea /
 * contenteditable）管不到它，所以由预览区自己接管。
 */

/** 复制类条目；`selection` 是右键那一刻的选中文本（菜单打开后选区可能已经丢了） */
export function previewCopyItems(selection: string, content: string): UiMenuEntry[] {
  return [
    { key: 'copy-selection', label: '复制选中', icon: Copy, disabled: !selection.trim() },
    { key: 'copy-all', label: '复制全文', icon: FileText, disabled: !content.trim() },
    SEPARATOR,
  ]
}

/** 执行复制条目；返回要提示的文案，不是复制类 key 时返回 null（交回调用方继续处理） */
export function runPreviewCopy(key: string, selection: string, content: string): string | null {
  if (key === 'copy-selection') {
    const picked = selection.trim()
    if (!picked) return null
    void writeClipboard(picked)
    return '已复制选中内容'
  }
  if (key === 'copy-all') {
    if (!content.trim()) return null
    void writeClipboard(content)
    return '已复制全文'
  }
  return null
}
