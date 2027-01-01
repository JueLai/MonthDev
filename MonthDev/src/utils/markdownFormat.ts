import { cutTextSegment, selectedTextSegments } from './markdownColor'

/**
 * Markdown 预览区（所见即所得）里的常用格式：右键「样式」二级菜单用。
 * 这些动作直接改 contenteditable 里的 DOM，再由 utils/markdownEdit.ts 还原成 Markdown；
 * 改完由调用方派发 input 事件，让 DocPreview 回写源码。
 */

/** 右键「样式」菜单里的动作 */
export type TextFormatAction =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'quote'
  | 'ul'
  | 'ol'
  | 'pre'
  | 'table'
  | 'clear'

function currentRange(root: HTMLElement): Range | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  return root.contains(range.commonAncestorContainer) ? range : null
}

/** 光标所在的顶层块（root 的直接子元素） */
function topBlockOf(root: HTMLElement, node: Node | null): HTMLElement | null {
  let el: HTMLElement | null = node instanceof HTMLElement ? node : (node?.parentElement ?? null)
  while (el && el.parentElement !== root) el = el.parentElement
  return el
}

/**
 * 跑一个 execCommand。
 * 先关掉 styleWithCSS：否则浏览器会把加粗写成 `<span style="font-weight:bold">`，
 * 而 Markdown 序列化只认 `<b>` / `<strong>`（见 utils/markdownEdit.ts）。
 */
function runCommand(command: string, value?: string): boolean {
  try {
    document.execCommand('styleWithCSS', false, 'false')
    return document.execCommand(command, false, value)
  } catch {
    return false
  }
}

/** 光标所在顶层块的标签名（大写）；不在任何块里时返回空串 */
function currentBlockTag(root: HTMLElement, range: Range): string {
  return topBlockOf(root, range.startContainer)?.tagName ?? ''
}

/** 标题 / 引用：已经是这个块级格式时切回普通段落 */
function toggleBlock(root: HTMLElement, range: Range, tag: 'h1' | 'h2' | 'h3' | 'blockquote'): boolean {
  const active = currentBlockTag(root, range) === tag.toUpperCase()
  const target = active ? 'p' : tag
  // 有的浏览器只认 `<h1>` 这种写法，一种是另一种的退回
  return runCommand('formatBlock', target) || runCommand('formatBlock', `<${target}>`)
}

/** 行内代码：把选中的每段文本各包一层 `<code>`（跨行内标签时逐段包） */
function applyInlineCode(root: HTMLElement): boolean {
  const segments = selectedTextSegments(root)
  if (!segments.length) return false

  let changed = false
  for (const segment of segments) {
    const text = cutTextSegment(segment)
    const parent = text.parentElement
    // 已经在行内代码里就不再套一层
    if (!parent || parent.closest('code')) continue
    const code = document.createElement('code')
    text.replaceWith(code)
    code.appendChild(text)
    changed = true
  }
  return changed
}

/** 把光标落到元素末尾（优先放到最后一个文本节点里） */
function placeCaretAtEnd(el: HTMLElement): void {
  const selection = window.getSelection()
  if (!selection) return
  const last = el.lastChild
  if (last && last.nodeType === Node.TEXT_NODE) {
    selection.collapse(last, (last.textContent ?? '').length)
    return
  }
  selection.collapse(el, el.childNodes.length)
}

/**
 * 代码块：光标所在的段落（含标题、引用）转成围栏代码块；
 * 已经在代码块里时转回普通段落。
 */
function toggleCodeBlock(root: HTMLElement, range: Range): boolean {
  const block = topBlockOf(root, range.startContainer)
  if (!block) return false
  const tag = block.tagName

  if (tag === 'PRE') {
    const paragraph = document.createElement('p')
    const text = (block.querySelector('code')?.textContent ?? block.textContent ?? '').trim()
    if (text) paragraph.textContent = text
    else paragraph.appendChild(document.createElement('br'))
    block.replaceWith(paragraph)
    placeCaretAtEnd(paragraph)
    return true
  }
  if (tag !== 'P' && tag !== 'DIV' && tag !== 'BLOCKQUOTE' && !/^H[1-6]$/.test(tag)) return false

  const pre = document.createElement('pre')
  const code = document.createElement('code')
  const text = (block.textContent ?? '').replace(/\u00a0/g, '')
  if (text) code.textContent = text
  else code.appendChild(document.createElement('br'))
  pre.appendChild(code)
  block.replaceWith(pre)
  placeCaretAtEnd(code)
  return true
}

/** 空单元格里放一个 <br> 才能落光标；转 Markdown 时 <br> 不产生字符（见 markdownEdit 的 cellText） */
function emptyCell(tag: 'th' | 'td'): HTMLElement {
  const cell = document.createElement(tag)
  cell.appendChild(document.createElement('br'))
  return cell
}

/** 把光标放到单元格开头 */
function placeCaretInCell(cell: HTMLElement | null | undefined): void {
  const selection = window.getSelection()
  if (!cell || !selection) return
  const range = document.createRange()
  range.setStart(cell, 0)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
}

const TABLE_ROWS = 3
const TABLE_COLS = 3

/** 光标所在的单元格（不在表格里时返回 null） */
function cellOf(root: HTMLElement, range: Range): HTMLTableCellElement | null {
  const start = range.startContainer
  const el = start instanceof HTMLElement ? start : start.parentElement
  const cell = el?.closest('th, td') ?? null
  if (!cell || !root.contains(cell) || !cell.closest('table')) return null
  return cell as HTMLTableCellElement
}

/** 当前选区 / 光标是否在表格内（右键菜单靠它决定要不要露「表格」子菜单） */
export function selectionInTable(root: HTMLElement): boolean {
  const range = currentRange(root)
  return Boolean(range && cellOf(root, range))
}

/**
 * 在光标所在块后面插入一个空表格（块的正文是空的就直接替换掉它），并把光标放进第一个单元格。
 * 光标已经在表格里时不插入：否则会在表格后面再接一张表（两张表还会被当成重复内容）。
 */
function insertTable(root: HTMLElement, range: Range): boolean {
  if (cellOf(root, range)) return false

  const table = document.createElement('table')
  const head = document.createElement('thead')
  const headRow = document.createElement('tr')
  for (let col = 0; col < TABLE_COLS; col += 1) headRow.appendChild(emptyCell('th'))
  head.appendChild(headRow)

  const body = document.createElement('tbody')
  for (let row = 1; row < TABLE_ROWS; row += 1) {
    const line = document.createElement('tr')
    for (let col = 0; col < TABLE_COLS; col += 1) line.appendChild(emptyCell('td'))
    body.appendChild(line)
  }
  table.append(head, body)

  const block = topBlockOf(root, range.startContainer)
  // 光标在列表 / 引用里时 block 是顶层容器（ul / ol / blockquote），表格插在它后面，不会被包进列表项
  if (block && block.tagName === 'P' && !(block.textContent ?? '').trim()) block.replaceWith(table)
  else if (block) block.after(table)
  else root.appendChild(table)

  placeCaretInCell(table.querySelector<HTMLElement>('th, td'))
  return true
}

/** 在表格末尾追加一行（列数对齐表头），光标落到新行第一格；失败返回 null */
export function appendTableRow(table: HTMLTableElement): HTMLTableRowElement | null {
  if (!table.isConnected) return null
  const header = table.tHead?.rows[0] ?? table.rows[0]
  const width = header?.cells.length ?? 1
  const body = table.tBodies[0] ?? table.appendChild(document.createElement('tbody'))
  const row = document.createElement('tr')
  for (let col = 0; col < width; col += 1) row.appendChild(emptyCell('td'))
  body.appendChild(row)
  placeCaretInCell(row.cells[0])
  return row
}

/** 在表格最右侧追加一列（表头行用 th，表体行用 td） */
export function appendTableColumn(table: HTMLTableElement): boolean {
  if (!table.isConnected || !table.rows.length) return false
  for (const line of Array.from(table.rows)) {
    const tag = line.parentElement?.tagName === 'THEAD' ? 'th' : 'td'
    line.appendChild(emptyCell(tag))
  }
  return true
}

/** 表格删除动作（增行 / 增列用悬停的加号按钮，见 appendTableRow / appendTableColumn） */
export type TableAction = 'del-row' | 'del-col'

/** 在光标所在的行 / 列上删一行或一列；返回是否真的改动了 DOM */
export function applyTableAction(root: HTMLElement, action: TableAction): boolean {
  const range = currentRange(root)
  if (!range) return false
  const cell = cellOf(root, range)
  if (!cell) return false
  const row = cell.parentElement as HTMLTableRowElement | null
  const table = cell.closest('table')
  if (!row || !table) return false
  const columnIndex = cell.cellIndex
  const isHeadRow = row.parentElement?.tagName === 'THEAD'

  if (action === 'del-row') {
    // 表头行删了 Markdown 表格就不成立了，只有表体行能删
    if (isHeadRow) return false
    row.remove()
    const nextRow = table.tBodies[0]?.rows[0] ?? table.rows[0]
    placeCaretInCell(nextRow?.cells[Math.min(columnIndex, (nextRow?.cells.length ?? 1) - 1)])
    return true
  }

  // del-col：最后一列不能删，否则表格就没有列了
  if (row.cells.length <= 1) return false
  for (const line of Array.from(table.rows)) line.cells[columnIndex]?.remove()
  const target = row.cells[Math.min(columnIndex, row.cells.length - 1)]
  placeCaretInCell(target)
  return true
}

/** 对当前选区（或光标所在块）执行一个格式动作；返回是否真的改动了 DOM */
export function applyTextFormat(root: HTMLElement, action: TextFormatAction): boolean {
  const range = currentRange(root)
  if (!range) return false

  switch (action) {
    case 'bold':
      return runCommand('bold')
    case 'italic':
      return runCommand('italic')
    case 'strike':
      return runCommand('strikeThrough')
    case 'code':
      return applyInlineCode(root)
    case 'h1':
    case 'h2':
    case 'h3':
      return toggleBlock(root, range, action)
    case 'quote':
      return toggleBlock(root, range, 'blockquote')
    case 'ul':
      return runCommand('insertUnorderedList')
    case 'ol':
      return runCommand('insertOrderedList')
    case 'pre':
      return toggleCodeBlock(root, range)
    case 'table':
      return insertTable(root, range)
    case 'clear':
      return runCommand('removeFormat')
    default:
      return false
  }
}
