/** 规则加载器：全局规则位于数据目录 rules，项目规则位于 `.monthdev/rules`。 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'
import { flagValue, parseFrontmatter } from '../../lib/frontmatter.js'

export type RuleSource = 'global' | 'project'

export interface RuleDef {
  id: string
  name: string
  description: string
  content: string
  enabled: boolean
  source: RuleSource
  file: string
  updated_at: string
}

export interface RuleInput {
  name?: string
  description?: string
  content: string
  enabled?: boolean
}

const PROJECT_RULES_DIR = ['.monthdev', 'rules']
const RULE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const MAX_RULE_CONTENT = 20_000
const MAX_SINGLE_RULE_CHARS = 8_000
const MAX_RULES_CHARS = 24_000

function normalizeId(raw: string): string {
  const id = raw.trim().replace(/\.(md|markdown)$/i, '')
  if (!RULE_ID_PATTERN.test(id)) {
    throw new HttpError(
      400,
      '规则 ID 仅支持字母、数字、点、下划线和连字符，需以字母或数字开头且不超过 64 个字符'
    )
  }
  return id
}

function buildRule(
  text: string,
  id: string,
  source: RuleSource,
  file: string,
  updatedAt: string
): RuleDef | null {
  const { meta, body } = parseFrontmatter(text)
  if (!body) return null
  const name = String(meta.name ?? '').trim() || id
  const description = String(meta.description ?? '').trim()
  return {
    id,
    name,
    description,
    content: body,
    enabled: flagValue(meta.enabled ?? true),
    source,
    file,
    updated_at: updatedAt,
  }
}

function readRuleDir(dir: string, source: RuleSource): RuleDef[] {
  if (!existsSync(dir)) return []
  let files: string[]
  try {
    files = readdirSync(dir)
      .filter((file) => /\.(md|markdown)$/i.test(file))
      .sort((left, right) => left.localeCompare(right))
  } catch {
    return []
  }

  const result: RuleDef[] = []
  for (const file of files) {
    const fullPath = path.join(dir, file)
    try {
      const id = path.basename(file, path.extname(file))
      const text = readFileSync(fullPath, 'utf8')
      const rule = buildRule(text, id, source, fullPath, statSync(fullPath).mtime.toISOString())
      if (rule) result.push(rule)
      else console.warn(`[rules] 忽略空规则文件：${fullPath}`)
    } catch (error) {
      console.warn(`[rules] 读取规则文件失败：${fullPath}：${(error as Error).message}`)
    }
  }
  return result
}

export function loadGlobalRules(): RuleDef[] {
  return readRuleDir(settings.globalRulesDir, 'global')
}

export function loadProjectRules(root: string | null | undefined): RuleDef[] {
  if (!root) return []
  return readRuleDir(path.join(root, ...PROJECT_RULES_DIR), 'project')
}

/** 合并全局与项目规则：同 id 时项目覆盖全局，仅返回启用项。 */
export function listEffectiveRules(root?: string | null): RuleDef[] {
  const projectRules = loadProjectRules(root)
  const projectIds = new Set(projectRules.map((rule) => rule.id))
  return [
    ...loadGlobalRules().filter((rule) => !projectIds.has(rule.id)),
    ...projectRules,
  ].filter((rule) => rule.enabled)
}

/** 生成注入系统提示词的规则段落；没有生效规则时返回空字符串。 */
export function buildRulesPromptSection(root?: string | null): string {
  const rules = listEffectiveRules(root)
  if (!rules.length) return ''

  const header =
    '## 用户规则与项目规则\n以下规则来自全局设置或项目 .monthdev/rules，必须遵守；与其他说明冲突时，以项目规则优先。'
  const blocks: string[] = []
  let used = header.length
  let omitted = 0

  for (const rule of rules) {
    let content = rule.content.trim()
    if (content.length > MAX_SINGLE_RULE_CHARS) {
      content = `${content.slice(0, MAX_SINGLE_RULE_CHARS)}\n…（内容过长已截断）`
    }
    const label = rule.source === 'project' ? '项目规则' : '全局规则'
    const lines = [`### 规则：${rule.name}（${label}）`]
    if (rule.description) lines.push(`说明：${rule.description}`)
    lines.push(content)
    const block = lines.join('\n')
    if (used + block.length + 2 > MAX_RULES_CHARS) {
      omitted += 1
      continue
    }
    blocks.push(block)
    used += block.length + 2
  }

  if (!blocks.length) return ''
  const parts = [header, ...blocks]
  if (omitted > 0) parts.push(`（规则内容较多，另有 ${omitted} 条规则因篇幅限制未注入）`)
  return parts.join('\n\n')
}

function rulesDir(source: RuleSource, root?: string | null): string {
  if (source === 'global') return settings.globalRulesDir
  if (!root) throw new HttpError(400, '缺少项目，无法管理项目规则')
  return path.join(root, ...PROJECT_RULES_DIR)
}

function encodeScalar(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim()
  if (!clean) return '""'
  if (clean.startsWith('[') || clean.startsWith('"') || clean.startsWith("'")) {
    return `"${clean.replace(/"/g, "'")}"`
  }
  return clean
}

function serializeRule(input: Required<Pick<RuleInput, 'content'>> & {
  name: string
  description: string
  enabled: boolean
}): string {
  const lines = [
    '---',
    `name: ${encodeScalar(input.name)}`,
    `description: ${encodeScalar(input.description)}`,
    `enabled: ${input.enabled}`,
    '---',
    '',
    input.content.trim(),
    '',
  ]
  return lines.join('\n')
}

/** 新建或覆盖规则文件，返回写入后的规则。 */
export function saveRule(
  source: RuleSource,
  rawId: string,
  input: RuleInput,
  root?: string | null
): RuleDef {
  const id = normalizeId(rawId)
  const content = String(input.content ?? '').trim()
  if (!content) throw new HttpError(400, '规则内容不能为空')
  if (content.length > MAX_RULE_CONTENT) {
    throw new HttpError(400, `规则内容不能超过 ${MAX_RULE_CONTENT} 个字符`)
  }

  const dir = rulesDir(source, root)
  mkdirSync(dir, { recursive: true })
  const name = String(input.name ?? '').trim().slice(0, 80) || id
  const description = String(input.description ?? '').trim().replace(/\s+/g, ' ').slice(0, 200)
  const enabled = input.enabled !== false
  const file = path.join(dir, `${id}.md`)
  writeFileSync(file, serializeRule({ name, description, enabled, content }), 'utf8')

  return {
    id,
    name,
    description,
    content,
    enabled,
    source,
    file,
    updated_at: new Date().toISOString(),
  }
}

export function deleteRule(source: RuleSource, rawId: string, root?: string | null): void {
  const id = normalizeId(rawId)
  const file = path.join(rulesDir(source, root), `${id}.md`)
  if (!existsSync(file)) throw new HttpError(404, '规则不存在')
  rmSync(file)
}
