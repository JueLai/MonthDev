/** 技能加载器：合并内置技能与项目级 `.monthdev/skills/*.md`。 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { normalizeToolNames } from '../agents/tools.js'
import type { SkillContextType, SkillDef, SkillMode, SkillSource, SkillSummary } from './types.js'

const BUILTIN_DIR = fileURLToPath(new URL('../../../skills', import.meta.url))
const PROJECT_SKILLS_DIR = ['.monthdev', 'skills']
const VALID_CONTEXTS: SkillContextType[] = ['git_diff', 'active_file', 'selection']

function parseScalar(raw: string): unknown {
  const value = raw.trim()
  if (!value) return ''
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1)
  }
  if (value === 'true') return true
  if (value === 'false') return false
  return value
}

/** 解析受限的 YAML frontmatter：标量、行内数组与块数组。 */
function parseFrontmatter(text: string): { meta: Record<string, unknown>; body: string } {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return { meta: {}, body: normalized.trim() }
  const lines = normalized.split('\n')
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    if ((lines[index] ?? '').trim() === '---') {
      end = index
      break
    }
  }
  if (end === -1) return { meta: {}, body: normalized.trim() }

  const meta: Record<string, unknown> = {}
  let currentKey = ''
  for (let index = 1; index < end; index += 1) {
    const line = (lines[index] ?? '').trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('- ') && currentKey) {
      const list = Array.isArray(meta[currentKey]) ? (meta[currentKey] as unknown[]) : []
      list.push(parseScalar(line.slice(2)))
      meta[currentKey] = list
      continue
    }
    const separator = line.indexOf(':')
    if (separator <= 0) {
      currentKey = ''
      continue
    }
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()
    currentKey = key
    if (!value) {
      meta[key] = []
      continue
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim()
      meta[key] = inner
        ? inner.split(',').map((item) => parseScalar(item))
        : []
      continue
    }
    meta[key] = parseScalar(value)
  }

  return { meta, body: lines.slice(end + 1).join('\n').trim() }
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean)
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

function flagValue(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    return !['false', '0', 'no', 'off'].includes(value.trim().toLowerCase())
  }
  return true
}

function buildSkill(text: string, fallbackId: string, source: SkillSource): SkillDef | null {
  const { meta, body } = parseFrontmatter(text)
  const id = String(meta.id ?? fallbackId).trim()
  const name = String(meta.name ?? '').trim() || id
  const description = String(meta.description ?? '').trim()
  if (!id || !name || !description || !body) return null

  const rawSlash = String(meta.slash ?? id).trim().replace(/^\/+/, '').split(/\s+/)[0] ?? ''
  const slash = rawSlash || id
  const mode: SkillMode = String(meta.mode ?? '').trim() === 'agent' ? 'agent' : 'chat'
  const context = stringList(meta.context).filter((item): item is SkillContextType =>
    (VALID_CONTEXTS as string[]).includes(item)
  )

  return {
    id,
    name,
    description,
    slash,
    mode,
    tools: normalizeToolNames(stringList(meta.tools)),
    context,
    instructions: body,
    source,
    enabled: flagValue(meta.enabled ?? true),
  }
}

function readSkillDir(dir: string, source: SkillSource): SkillDef[] {
  if (!existsSync(dir)) return []
  let files: string[]
  try {
    files = readdirSync(dir)
      .filter((file) => /\.(md|markdown)$/i.test(file))
      .sort((left, right) => left.localeCompare(right))
  } catch {
    return []
  }

  const result: SkillDef[] = []
  for (const file of files) {
    try {
      const text = readFileSync(path.join(dir, file), 'utf8')
      const fallbackId = path.basename(file, path.extname(file))
      const skill = buildSkill(text, fallbackId, source)
      if (skill) {
        result.push(skill)
      } else {
        console.warn(`[skills] 忽略无效技能文件：${path.join(dir, file)}`)
      }
    } catch (error) {
      console.warn(`[skills] 读取技能文件失败：${path.join(dir, file)}：${(error as Error).message}`)
    }
  }
  return result
}

/** 列出可用技能：内置优先，项目级同 id 覆盖内置；已停用的不返回。 */
export function listSkills(root: string): SkillDef[] {
  const merged = new Map<string, SkillDef>()
  for (const skill of readSkillDir(BUILTIN_DIR, 'builtin')) merged.set(skill.id, skill)
  for (const skill of readSkillDir(path.join(root, ...PROJECT_SKILLS_DIR), 'project')) {
    merged.set(skill.id, skill)
  }
  return [...merged.values()].filter((skill) => skill.enabled)
}

/** 按技能 id 或斜杠命令查找可用技能。 */
export function getSkill(root: string, key: string): SkillDef | null {
  const wanted = key.trim().replace(/^\/+/, '').toLowerCase()
  if (!wanted) return null
  return (
    listSkills(root).find(
      (skill) => skill.id.toLowerCase() === wanted || skill.slash.toLowerCase() === wanted
    ) ?? null
  )
}

export function toSkillSummary(skill: SkillDef): SkillSummary {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    slash: skill.slash,
    mode: skill.mode,
    tools: skill.tools,
    context: skill.context,
    source: skill.source,
  }
}
