import type MarkdownIt from 'markdown-it'
import type { StateBlock, StateCore } from 'markdown-it'

/**
 * 表格列宽。
 *
 * 标准 Markdown 表格没有列宽语法，这里把列宽存成表格上方的一行 HTML 注释：
 *
 *   <!-- md-table: 120,auto,200 -->
 *   | 名称 | 说明 | 备注 |
 *   | --- | --- | --- |
 *
 * `auto` 表示跟随表头文字宽度自动撑开（默认），数字表示用户手动拖出来的像素宽。
 * markdown-it 的 `html` 选项是关的，所以再写一个只认这种注释的块级规则，
 * 解析后把列宽挂到表格的 `data-col-widths` 属性上；其它 HTML 仍然按普通文字显示。
 *
 * 布局用 `table-layout: fixed` + 显式列宽：不依赖各浏览器对 `max-width` 的不同处理，
 * 列宽完全由这里算（见 applyTableWidths）。
 */

type Markdown = InstanceType<typeof MarkdownIt>

/** 一列的宽度：像素数，或 auto（跟随表头文字） */
export type ColumnWidth = number | 'auto'

/** 手动拖动列宽的最小 / 最大像素 */
export const COL_WIDTH_MIN = 30
export const COL_WIDTH_MAX = 300
/** 自动列宽的上限（手动拖动可以更宽） */
const AUTO_WIDTH_MAX = 200
/** 单元格左右 padding（12px * 2）+ 左右边框 */
const CELL_CHROME = 26
/** 列宽注释行的格式 */
const WIDTH_COMMENT = /^<!--\s*md-table\s*:\s*(.*?)\s*-->$/

export function clampColumnWidth(value: number): number {
  if (!Number.isFinite(value)) return COL_WIDTH_MIN
  return Math.round(Math.min(COL_WIDTH_MAX, Math.max(COL_WIDTH_MIN, value)))
}

/** 解析 `120,auto,200` 这样的列宽串；不合法的项当 auto */
export function parseColumnWidths(raw: string): ColumnWidth[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      if (part.toLowerCase() === 'auto') return 'auto'
      const value = Number(part)
      return Number.isFinite(value) ? clampColumnWidth(value) : 'auto'
    })
}

export function serializeColumnWidths(widths: ColumnWidth[]): string {
  return widths.map((width) => (width === 'auto' ? 'auto' : String(clampColumnWidth(width)))).join(',')
}

/** 块级规则：单独一行的列宽注释 */
function tableWidthRule(state: StateBlock, startLine: number, _endLine: number, silent: boolean): boolean {
  const pos = state.bMarks[startLine] + state.tShift[startLine]
  const max = state.eMarks[startLine]
  const line = state.src.slice(pos, max).trim()
  const match = WIDTH_COMMENT.exec(line)
  if (!match) return false
  if (silent) return true

  const token = state.push('table_width_comment', '', 0)
  token.map = [startLine, startLine + 1]
  token.content = line
  token.meta = { widths: parseColumnWidths(match[1] ?? '') }
  state.line = startLine + 1
  return true
}

/** 把列宽注释挂到紧随其后的表格上；没有紧跟表格时按原文显示，不吃掉用户写的内容 */
function attachTableWidths(state: StateCore): void {
  const tokens = state.tokens
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index]
    if (token.type !== 'table_width_comment') continue

    const next = tokens[index + 1]
    const widths = (token.meta as { widths?: ColumnWidth[] } | null)?.widths ?? []
    if (next && next.type === 'table_open' && widths.length) {
      next.attrSet('data-col-widths', serializeColumnWidths(widths))
      tokens.splice(index, 1)
      continue
    }

    const inline = new state.Token('inline', '', 0)
    inline.content = token.content
    inline.children = []
    state.md.inline.parse(token.content, state.md, state.env, inline.children)
    const open = new state.Token('paragraph_open', 'p', 1)
    const close = new state.Token('paragraph_close', 'p', -1)
    tokens.splice(index, 1, open, inline, close)
  }
}

/** 给 markdown-it 加上表格列宽注释的解析（`data-col-widths` 由 attrSet 输出到 <table> 上） */
export function tableWidthPlugin(md: Markdown): void {
  md.block.ruler.before('html_block', 'table_width_comment', tableWidthRule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  })
  md.core.ruler.push('table_width_attach', attachTableWidths)
}

/** 表格第一行（表头行）的单元格；空表返回空数组 */
function headerCells(table: HTMLElement): HTMLTableCellElement[] {
  const row = table.querySelector('thead tr') ?? table.querySelector('tr')
  if (!row) return []
  return Array.from(row.children).filter(
    (cell): cell is HTMLTableCellElement => cell.tagName === 'TH' || cell.tagName === 'TD',
  )
}

/** 表格当前的列宽模型（长度对齐实际列数，缺的补 auto） */
export function tableColumnWidths(table: HTMLElement): ColumnWidth[] {
  const stored = parseColumnWidths(table.getAttribute('data-col-widths') ?? '')
  const count = Math.max(headerCells(table).length, stored.length)
  return Array.from({ length: count }, (_, index) => stored[index] ?? 'auto')
}

let measureContext: CanvasRenderingContext2D | null | undefined

/** 量文字宽度：用 canvas 的字体排版；量不了（无 canvas）时返回 0，调用方退回按字符估算 */
function measureText(cell: HTMLElement, text: string): number {
  if (measureContext === undefined) {
    try {
      measureContext = document.createElement('canvas').getContext('2d')
    } catch {
      measureContext = null
    }
  }
  if (!measureContext) return 0
  const style = window.getComputedStyle(cell)
  measureContext.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  return measureContext.measureText(text).width
}

/** 按字符估算文字宽度（全角按 14px，半角按 8px）：没有 canvas 时的退路 */
function estimateText(text: string): number {
  let width = 0
  for (const char of text) width += char.codePointAt(0)! > 0x2e80 ? 14 : 8
  return width
}

/** 自动列宽：跟随表头文字宽度撑开，上限 AUTO_WIDTH_MAX */
export function autoColumnWidth(cell: HTMLElement): number {
  const text = (cell.textContent ?? '').replace(/\u200b/g, '').trim()
  const measured = text ? measureText(cell, text) : 0
  const width = measured > 0 ? measured : estimateText(text)
  return clampColumnWidth(Math.min(AUTO_WIDTH_MAX, Math.max(COL_WIDTH_MIN, width + CELL_CHROME)))
}

/**
 * 把列宽算成实际像素：
 * 1. 手动列宽直接用（30–300）；auto 列按表头文字宽度撑开，最多 200；
 * 2. 总宽超过容器宽度时整体按比例压缩（每列不低于 30），表格不会把页面撑横；
 * 3. 总宽不足容器宽度时，把剩余宽度平均分给各列（优先 auto 列，全是手动列时平分给所有列），
 *    让表格始终占满一行。
 */
export function resolveColumnWidths(
  table: HTMLElement,
  containerWidth: number,
  model: ColumnWidth[] = tableColumnWidths(table),
): number[] {
  const cells = headerCells(table)
  const widths = cells.map((cell, index) => {
    const value = model[index] ?? 'auto'
    return value === 'auto' ? autoColumnWidth(cell) : clampColumnWidth(value)
  })
  const total = widths.reduce((sum, width) => sum + width, 0)

  if (containerWidth > 0 && total > containerWidth) {
    const limit = Math.max(containerWidth, widths.length * COL_WIDTH_MIN)
    const scaled = widths.map((width) =>
      Math.max(COL_WIDTH_MIN, Math.round((width * limit) / total)),
    )
    // 取整后总和可能比容器宽出几像素：从最宽的列往下减，免得表格把页面撑横
    let sum = scaled.reduce((acc, width) => acc + width, 0)
    while (sum > limit) {
      const widest = scaled.indexOf(Math.max(...scaled))
      if (scaled[widest] <= COL_WIDTH_MIN) break
      scaled[widest] -= 1
      sum -= 1
    }
    return scaled
  }

  // 没拉满一行：把剩余宽度平均分掉（手动拖过的列尽量保持自己设的宽度，优先补给 auto 列）
  if (containerWidth > 0 && total < containerWidth) {
    const extra = containerWidth - total
    const autoIndexes = widths
      .map((_, index) => index)
      .filter((index) => (model[index] ?? 'auto') === 'auto')
    const targets = autoIndexes.length ? autoIndexes : widths.map((_, index) => index)
    const share = Math.floor(extra / targets.length)
    let rest = extra - share * targets.length
    const expanded = widths.slice()
    for (const index of targets) {
      expanded[index] += share
      if (rest > 0) {
        expanded[index] += 1
        rest -= 1
      }
    }
    return expanded
  }

  return widths
}

/** 把算好的列宽写到表格上（fixed 布局 + 单元格宽度），并同步 data-col-widths */
export function applyTableWidths(
  table: HTMLTableElement,
  containerWidth: number,
  model?: ColumnWidth[],
): void {
  const source = model ?? tableColumnWidths(table)
  const widths = resolveColumnWidths(table, containerWidth, source)
  if (!widths.length) return

  const total = widths.reduce((sum, width) => sum + width, 0)
  table.style.tableLayout = 'fixed'
  table.style.width = `${total}px`
  for (const row of Array.from(table.rows)) {
    for (let index = 0; index < widths.length; index += 1) {
      const cell = row.cells[index]
      if (cell) cell.style.width = `${widths[index]}px`
    }
  }

  // 列数变了（增删列）时把列宽串补齐，写回 Markdown 时才能对准每一列；
  // 本来就没有列宽（全 auto）的表格不凭空加这条注释
  const existing = table.getAttribute('data-col-widths')
  const serialized = serializeColumnWidths(source)
  if ((existing !== null || source.some((width) => width !== 'auto')) && existing !== serialized) {
    table.setAttribute('data-col-widths', serialized)
  }
}
