/** 命令输出治理：优先提取可修复的错误行，再对长输出做截断。 */

const ERROR_LINE_PATTERNS: RegExp[] = [
  /\berror\s+TS\d+/i,
  /^\s*\[?(?:error|fatal)\]?\b[:：]?/i,
  /^\s*npm error\b/i,
  /\b(?:SyntaxError|TypeError|ReferenceError|RangeError|EvalError|URIError|ModuleNotFoundError|ImportError)\b/,
  /\b(?:Cannot find|is not assignable|does not exist|Failed to (?:compile|resolve|load|build|start)|Build failed|Command failed|ELIFECYCLE)\b/i,
  /\[vite[^\]]*\]\s*(?:error|failed)/i,
  /^\s*(?:✘|✗|×|❌)/,
  /\bERR_[A-Z0-9_]+\b/,
  /(?:错误|失败|异常)\s*[:：]/,
]

const NON_ERROR_PATTERNS: RegExp[] = [
  /0\s*(?:个)?\s*(?:错误|error)/i,
  /\bno errors?\b/i,
  /error[_-]?count\s*[:=]\s*0/i,
]

/**
 * 去掉 Windows PowerShell 给本机命令 stderr 套的错误记录装饰：
 * 「所在位置 行:1 字符: 66」「+ ~~~」「+ CategoryInfo …」「+ FullyQualifiedErrorId …」。
 * 只删这些固定格式的行，正文（第一行的 `node : boom`）保留，输出因此变得可读。
 */
const SHELL_NOISE_PATTERNS: RegExp[] = [
  /^\s*所在位置 (?:\S+ ?)?行[:：]\s*\d+\s*字符[:：]\s*\d+\s*$/,
  /^\s*At line:\d+ char:\d+\s*$/,
  /^\s*\+\s/, // 定位指针行与 CategoryInfo / FullyQualifiedErrorId 行
]

export function stripShellNoise(text: string): string {
  if (!text) return text
  const lines = text.split(/\r\n|\r|\n/)
  const kept: string[] = []
  let removed = false
  for (const line of lines) {
    if (SHELL_NOISE_PATTERNS.some((pattern) => pattern.test(line))) {
      removed = true
      continue
    }
    kept.push(line)
  }
  if (!removed) return text
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** 截断长文本：保留开头与结尾，开头优先保证错误摘要不被截掉。 */
export function clipOutput(text: string, max = 6000): string {
  if (text.length <= max) return text
  const head = Math.max(1, Math.floor(max * 0.65))
  const tail = Math.max(1, max - head - 40)
  return `${text.slice(0, head)}\n...[输出过长，已截断 ${text.length - head - tail} 字符]...\n${text.slice(-tail)}`
}

/** 保留文本末尾，用于没有错误摘要时展示原始输出。 */
export function tailOutput(text: string, max = 3500): string {
  if (text.length <= max) return text
  return `...[输出开头已省略]...\n${text.slice(-max)}`
}

/** 从输出中提取疑似错误行（去重、限量）。 */
export function extractErrorLines(text: string, limit = 30): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim()
    if (!line || line.length > 400) continue
    if (NON_ERROR_PATTERNS.some((pattern) => pattern.test(line))) continue
    if (!ERROR_LINE_PATTERNS.some((pattern) => pattern.test(line))) continue
    if (seen.has(line)) continue
    seen.add(line)
    result.push(line.slice(0, 240))
    if (result.length >= limit) break
  }
  return result
}

export interface OutputSummary {
  error_lines: string[]
  excerpt: string
}

/** 命令输出摘要：有错误行时把错误摘要放最前，再附输出末尾。 */
export function summarizeOutput(stdout: string, stderr: string): OutputSummary {
  const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n')
  if (!combined) return { error_lines: [], excerpt: '' }
  const errorLines = extractErrorLines(combined)
  if (errorLines.length === 0) {
    return { error_lines: [], excerpt: tailOutput(combined) }
  }
  return {
    error_lines: errorLines,
    excerpt: `错误摘要（${errorLines.length} 行，优先修复这些）：\n${errorLines
      .map((line) => `- ${line}`)
      .join('\n')}\n--- 原始输出末尾 ---\n${tailOutput(combined, 2500)}`,
  }
}
