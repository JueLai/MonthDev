/** 技能加载器：合并内置技能与项目级 `.monthdev/skills/*.md`。 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { flagValue, parseFrontmatter, stringList } from '../../lib/frontmatter.js'
import { normalizeToolNames } from '../agents/tools.js'
import { normalizeSkillActions } from './actions.js'
import type { SkillContextType, SkillDef, SkillMode, SkillSource, SkillSummary } from './types.js'

const BUILTIN_DIR = fileURLToPath(new URL('../../../skills', import.meta.url))
const PROJECT_SKILLS_DIR = ['.monthdev', 'skills']
const VALID_CONTEXTS: SkillContextType[] = ['git_diff', 'active_file', 'selection']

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
  const actions = normalizeSkillActions(stringList(meta.actions))

  return {
    id,
    name,
    description,
    slash,
    mode,
    tools: normalizeToolNames(stringList(meta.tools)),
    context,
    actions,
    // 声明了内置动作的技能默认只执行动作、不请求模型；显式写 send 时以它为准
    send: meta.send === undefined ? actions.length === 0 : flagValue(meta.send),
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
    actions: skill.actions,
    send: skill.send,
    source: skill.source,
  }
}
