/** 工具用到的文本 diff / patch 辅助：统一 diff、最接近位置提示与行号统计。 */

import type { Dict } from './types.js'

export function splitLines(text: string): string[] {
  if (!text) return []
  return text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)
}

export function textLines(text: string, limit = 200): string[] {
  const lines = splitLines(text)
  if (lines.length > limit) {
    return [...lines.slice(0, limit), `...[已截断 ${lines.length - limit} 行]`]
  }
  return lines
}

// ---------------------------------------------------------------- diff

interface DiffOp {
  type: 'equal' | 'add' | 'remove'
  line: string
}

function diffOps(oldLines: string[], newLines: string[]): DiffOp[] {
  let prefix = 0
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1
  }

  const head = oldLines.slice(0, prefix)
  const middleOld = oldLines.slice(prefix, oldLines.length - suffix)
  const middleNew = newLines.slice(prefix, newLines.length - suffix)
  const tail = oldLines.slice(oldLines.length - suffix)

  const ops: DiffOp[] = [
    ...head.map((line) => ({ type: 'equal' as const, line })),
  ]

  const rows = middleOld.length
  const cols = middleNew.length
  if (rows * cols > 4_000_000) {
    // 改动过大时退化为整体替换，避免内存爆炸
    ops.push(...middleOld.map((line) => ({ type: 'remove' as const, line })))
    ops.push(...middleNew.map((line) => ({ type: 'add' as const, line })))
  } else if (rows > 0 || cols > 0) {
    const width = cols + 1
    const table = new Uint32Array((rows + 1) * width)
    for (let row = rows - 1; row >= 0; row -= 1) {
      for (let col = cols - 1; col >= 0; col -= 1) {
        table[row * width + col] =
          middleOld[row] === middleNew[col]
            ? (table[(row + 1) * width + col + 1] as number) + 1
            : Math.max(
                table[(row + 1) * width + col] as number,
                table[row * width + col + 1] as number
              )
      }
    }
    let row = 0
    let col = 0
    while (row < rows && col < cols) {
      if (middleOld[row] === middleNew[col]) {
        ops.push({ type: 'equal', line: middleOld[row] as string })
        row += 1
        col += 1
      } else if (
        (table[(row + 1) * width + col] as number) >= (table[row * width + col + 1] as number)
      ) {
        ops.push({ type: 'remove', line: middleOld[row] as string })
        row += 1
      } else {
        ops.push({ type: 'add', line: middleNew[col] as string })
        col += 1
      }
    }
    while (row < rows) {
      ops.push({ type: 'remove', line: middleOld[row] as string })
      row += 1
    }
    while (col < cols) {
      ops.push({ type: 'add', line: middleNew[col] as string })
      col += 1
    }
  }

  ops.push(...tail.map((line) => ({ type: 'equal' as const, line })))
  return ops
}

function formatRange(start: number, stop: number): string {
  let beginning = start + 1
  const length = stop - start
  if (length === 1) return String(beginning)
  if (length === 0) beginning -= 1
  return `${beginning},${length}`
}

function buildUnifiedDiff(oldText: string, newText: string, file: string, context = 3): string[] {
  const oldLines = splitLines(oldText)
  const newLines = splitLines(newText)
  const ops = diffOps(oldLines, newLines)

  const lines: string[] = [`--- a/${file}`, `+++ b/${file}`]

  // 标注每个操作对应的旧/新行号，便于按上下文分组
  const oldAt: number[] = []
  const newAt: number[] = []
  let oldCursor = 0
  let newCursor = 0
  for (const op of ops) {
    oldAt.push(oldCursor)
    newAt.push(newCursor)
    if (op.type !== 'add') oldCursor += 1
    if (op.type !== 'remove') newCursor += 1
  }

  const changes: number[] = []
  ops.forEach((op, index) => {
    if (op.type !== 'equal') changes.push(index)
  })
  if (changes.length === 0) return lines

  let cursor = 0
  while (cursor < changes.length) {
    const first = changes[cursor] as number
    let last = first
    while (
      cursor + 1 < changes.length &&
      (changes[cursor + 1] as number) - last <= 2 * context + 1
    ) {
      cursor += 1
      last = changes[cursor] as number
    }
    cursor += 1

    const startOp = Math.max(0, first - context)
    const endOp = Math.min(ops.length - 1, last + context)
    const oldStart = oldAt[startOp] as number
    const newStart = newAt[startOp] as number
    let oldCount = 0
    let newCount = 0
    for (let index = startOp; index <= endOp; index += 1) {
      const op = ops[index] as DiffOp
      if (op.type !== 'add') oldCount += 1
      if (op.type !== 'remove') newCount += 1
    }

    lines.push(`@@ -${formatRange(oldStart, oldStart + oldCount)} +${formatRange(newStart, newStart + newCount)} @@`)
    for (let index = startOp; index <= endOp; index += 1) {
      const op = ops[index] as DiffOp
      if (op.type === 'equal') lines.push(` ${op.line}`)
      else if (op.type === 'add') lines.push(`+${op.line}`)
      else lines.push(`-${op.line}`)
    }
  }

  return lines
}

function lineNumberOf(text: string, index: number): number {
  let line = 1
  for (let cursor = 0; cursor < index && cursor < text.length; cursor += 1) {
    if (text.charCodeAt(cursor) === 10) line += 1
  }
  return line
}

export function occurrenceLineNumbers(text: string, needle: string, limit = 8): number[] {
  const lines: number[] = []
  let from = 0
  while (lines.length < limit) {
    const index = text.indexOf(needle, from)
    if (index === -1) break
    lines.push(lineNumberOf(text, index))
    from = index + Math.max(1, needle.length)
  }
  return lines
}

export function normalizeNewlines(text: string, eol: '\r\n' | '\n'): string {
  return text.replace(/\r\n|\r|\n/g, '\n').replace(/\n/g, eol)
}

/** 未匹配时给出文件中最接近 old_text 首行的位置与真实片段，帮助模型重新定位。 */
export function buildPatchMissHint(fileText: string, oldText: string): string {
  const fileLines = fileText.replace(/\r\n|\r/g, '\n').split('\n')
  const oldLines = oldText
    .replace(/\r\n|\r/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
  const anchor = oldLines.find((line) => line.trim().length > 0)?.trim() ?? ''
  if (!anchor) return ''
  const candidates: number[] = []
  for (let index = 0; index < fileLines.length; index += 1) {
    const line = (fileLines[index] ?? '').trimEnd()
    if (line.trim() === anchor || line.trimEnd().endsWith(anchor) || line.includes(anchor)) {
      candidates.push(index + 1)
      if (candidates.length >= 3) break
    }
  }
  if (candidates.length === 0) return ''
  return candidates
    .map((lineNo) => {
      const snippet = fileLines
        .slice(lineNo - 1, lineNo - 1 + Math.min(Math.max(oldLines.length, 1), 4))
        .join('\n')
        .slice(0, 240)
      return `可能位置：第 ${lineNo} 行附近，文件实际内容：\n${snippet}`
    })
    .join('\n')
}

export function buildDiff(
  oldText: string,
  newText: string,
  file: string
): { diff: Dict[]; additions: number; deletions: number } {
  const raw = buildUnifiedDiff(oldText, newText, file)
  const result: Dict[] = []
  let additions = 0
  let deletions = 0

  for (const line of raw) {
    if (line.startsWith('---') || line.startsWith('+++')) continue
    if (line.startsWith('@@')) {
      result.push({ type: 'context', text: line })
    } else if (line.startsWith('+')) {
      result.push({ type: 'add', text: line.slice(1) })
      additions += 1
    } else if (line.startsWith('-')) {
      result.push({ type: 'remove', text: line.slice(1) })
      deletions += 1
    } else {
      result.push({ type: 'context', text: line.startsWith(' ') ? line.slice(1) : line })
    }
  }

  return { diff: result.slice(0, 400), additions, deletions }
}

/** 把结构化 diff 还原成 +/- 文本预览，随工具结果一起回传，便于模型核对本次改动 */
export function diffPreview(diff: Dict[], limit = 60): string[] {
  const lines = diff.map((entry) => {
    const type = String(entry.type ?? 'context')
    const text = String(entry.text ?? '')
    if (text.startsWith('@@')) return text
    const mark = type === 'add' ? '+' : type === 'remove' ? '-' : ' '
    return `${mark}${text}`
  })
  if (lines.length <= limit) return lines
  return [...lines.slice(0, limit), `...[还有 ${lines.length - limit} 行未显示]`]
}
