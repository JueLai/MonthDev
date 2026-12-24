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

/** 按行切分并保留每行自己的行尾，供忽略行尾差异的补丁匹配使用。 */
interface LineSlice {
  text: string
  eol: string
  start: number
  end: number
}

function sliceLines(text: string): LineSlice[] {
  const lines: LineSlice[] = []
  const length = text.length
  let cursor = 0
  while (cursor < length) {
    let index = cursor
    while (index < length) {
      const char = text.charCodeAt(index)
      // \n \r \v \f：与 splitLines 保持同一套换行定义
      if (char === 10 || char === 13 || char === 11 || char === 12) break
      index += 1
    }
    const textEnd = index
    let eol = ''
    if (index < length) {
      if (text.charCodeAt(index) === 13 && text.charCodeAt(index + 1) === 10) {
        eol = '\r\n'
        index += 2
      } else {
        eol = text[index] as string
        index += 1
      }
    }
    lines.push({ text: text.slice(cursor, textEnd), eol, start: cursor, end: index })
    cursor = index
  }
  return lines
}

export interface PatchOccurrence {
  /** 命中位置的起始行号（1 基） */
  line: number
  /** 需要替换的区间 [start, end) */
  start: number
  end: number
  /** 命中区段的行尾风格，写回 new_text 时沿用它 */
  eol: string
}

/**
 * 忽略行尾差异，按行序列在文本里找出 old_text 的全部连续匹配。
 * 文件里 CRLF 与 LF 混用时也能正确命中，而且不改变文件原有换行风格。
 */
export function findPatchMatches(text: string, oldText: string, limit = 8): PatchOccurrence[] {
  const fileLines = sliceLines(text)
  const needleText = oldText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const trailingNewline = needleText.endsWith('\n')
  const needleLines = needleText.split('\n')
  if (trailingNewline) needleLines.pop()
  const count = needleLines.length
  if (!count || count > fileLines.length) return []

  const fallbackEol = text.includes('\r\n') ? '\r\n' : '\n'
  const result: PatchOccurrence[] = []
  for (let index = 0; index + count <= fileLines.length; index += 1) {
    let matched = true
    for (let offset = 0; offset < count; offset += 1) {
      if ((fileLines[index + offset] as LineSlice).text !== needleLines[offset]) {
        matched = false
        break
      }
    }
    if (!matched) continue
    const first = fileLines[index] as LineSlice
    const last = fileLines[index + count - 1] as LineSlice
    result.push({
      line: index + 1,
      start: first.start,
      // 旧文本带结尾换行时连行尾一起替换，否则只换到末行本体
      end: trailingNewline ? last.end : last.start + last.text.length,
      eol: first.eol || fallbackEol,
    })
    index += count - 1
    if (result.length >= limit) break
  }
  return result
}

/** 用 new_text 替换命中区段，new_text 内部行尾统一成命中区段原有的风格。 */
export function applyPatchMatch(text: string, match: PatchOccurrence, newText: string): string {
  const replacement = newText.replace(/\r\n|\r|\n/g, match.eol)
  return text.slice(0, match.start) + replacement + text.slice(match.end)
}

/** 未匹配时按行相似度找出文件里最接近 old_text 的位置，并指出 old_text 里哪些行不符。 */
export function buildPatchMissHint(fileText: string, oldText: string): string {
  const fileLines = splitLines(fileText).map((line) => line.trimEnd())
  const oldLines = splitLines(oldText).map((line) => line.trimEnd())
  const keys = oldLines
    .map((line, index) => ({ index, value: line.trim() }))
    .filter((item) => item.value.length > 0)
  if (!keys.length) return ''

  const scores: Array<{ start: number; score: number }> = []
  for (let start = 0; start < fileLines.length; start += 1) {
    let score = 0
    for (const key of keys) {
      const line = fileLines[start + key.index]
      if (line !== undefined && line.trim() === key.value) score += 1
    }
    if (score > 0) scores.push({ start, score })
  }
  if (!scores.length) return ''
  scores.sort((left, right) => right.score - left.score || left.start - right.start)

  // 只保留彼此不重叠的前 3 个候选
  const top: Array<{ start: number; score: number }> = []
  for (const item of scores) {
    if (top.some((picked) => Math.abs(picked.start - item.start) < Math.max(oldLines.length, 1))) {
      continue
    }
    top.push(item)
    if (top.length >= 3) break
  }

  return top
    .map((item) => {
      const rows = fileLines.slice(item.start, item.start + Math.min(oldLines.length, 8))
      const snippet = rows
        .map((line, offset) => `${item.start + offset + 1} | ${line}`)
        .join('\n')
        .slice(0, 600)
      const diffs: string[] = []
      for (let index = 0; index < oldLines.length && diffs.length < 3; index += 1) {
        const expected = (oldLines[index] ?? '').trim()
        const actualLine = fileLines[item.start + index]
        if ((actualLine ?? '').trim() === expected) continue
        if (!expected && actualLine === undefined) continue
        diffs.push(
          `  第 ${index + 1} 行 old_text 为「${expected.slice(0, 80)}」，文件为「${(actualLine ?? '').trim().slice(0, 80)}」`
        )
      }
      const head = `最相似位置：第 ${item.start + 1} 行（${item.score}/${keys.length} 行匹配），文件实际内容：\n${snippet}`
      return diffs.length ? `${head}\nold_text 中不符的行：\n${diffs.join('\n')}` : head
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

// ---------------------------------------------------------------- apply_patch

export interface PatchHunk {
  old_text: string
  new_text: string
}

export interface PatchApplyResult {
  /** 全部 hunk 都通过时的最终内容；有失败时等于原文 */
  content: string
  /** 逐个 hunk 的失败原因；非空表示整体未应用（all-or-nothing） */
  failures: string[]
}

/**
 * 把多处改动依次作用在同一份内容上，全部通过才算成功。
 *
 * edits 是按顺序依次作用于同一份中间内容的，所以前后两处改动不能重叠：
 * 某一处的 old_text 在原文里存在、却已被前面某处改掉时，
 * 报「被第 N 处改动覆盖」而不是「未找到」，否则只看到相似的中间内容，
 * 会被当成文件内容问题反复重试。
 */
export function applyPatchHunks(text: string, hunks: PatchHunk[], many: boolean): PatchApplyResult {
  let content = text
  const failures: string[] = []
  // 原文里的匹配位置，用来区分「文件里没有这段」与「有，但被前面几处改掉了」
  const originals = hunks.map((hunk) => findPatchMatches(text, hunk.old_text, 8))
  const applied: Array<{ index: number; start: number; end: number }> = []

  for (const [index, hunk] of hunks.entries()) {
    const label = many ? `第 ${index + 1} 处：` : ''
    const matches = findPatchMatches(content, hunk.old_text, 8)
    if (matches.length === 0) {
      const inOriginal = originals[index] ?? []
      const owner = applied.find((span) =>
        inOriginal.some((match) => match.start < span.end && span.start < match.end)
      )
      if (owner) {
        failures.push(
          [
            `${label}old_text 在原文里存在（第 ${inOriginal[0]?.line ?? 0} 行起），但该位置已被第 ${owner.index + 1} 处改动覆盖。`,
            'edits 按顺序依次作用在同一份内容上，前后两处改动不能重叠：同一区域的改动请合并成一处 edit，或拆成多次 apply_patch 调用。',
          ].join('\n')
        )
        continue
      }
      const hint = buildPatchMissHint(content, hunk.old_text)
      const note = index > 0 && hint ? '（提示：下面的内容与行号来自应用了前面几处改动之后的结果）' : ''
      failures.push(
        [
          `${label}old_text 未在文件中找到。`,
          ...(hint ? [[note, hint].filter(Boolean).join('\n')] : []),
        ].join('\n')
      )
      continue
    }
    if (matches.length > 1) {
      const lines = matches.map((match) => match.line)
      failures.push(
        `${label}old_text 出现 ${matches.length}${matches.length >= 8 ? ' 次以上' : ' 次'}（行：${lines.join('、')}），必须唯一匹配，请补充上下文行使其唯一。`
      )
      continue
    }
    content = applyPatchMatch(content, matches[0] as PatchOccurrence, hunk.new_text)
    const original = originals[index]?.[0]
    if (original) applied.push({ index, start: original.start, end: original.end })
  }

  return { content: failures.length ? text : content, failures }
}

