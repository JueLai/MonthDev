/** 技能加载器：合并内置技能与项目级 `.monthdev/skills/*.md`。 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { flagValue, parseFrontmatter, stringList } from '../../lib/frontmatter.js'
import { normalizeToolNames } from '../agents/tools.js'
import { BUILTIN_COMMANDS } from '../commands/builtin.js'
import { getSkillPrefs } from './prefs.js'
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
  // 内置动作已拆成独立的内置指令（见 services/commands/builtin.ts），技能不再带动作
  if (meta.actions !== undefined || meta.send !== undefined) {
    console.warn(`[skills] 技能 ${id} 里的 actions / send 已废弃并被忽略：内置动作已改为内置指令`)
  }
  if (BUILTIN_COMMANDS.some((command) => command.slash.toLowerCase() === slash.toLowerCase())) {
    console.warn(`[skills] 技能 ${id} 的斜杠名 /${slash} 与内置指令重名，输入该指令时会优先执行内置指令`)
  }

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
    // 两个可见性开关默认都是 true；写成 false 才关
    userInvocable: flagValue(meta['user-invocable'] ?? true),
    modelInvocable: flagValue(meta['model-invocable'] ?? true),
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

/** 系统提示词里的「可用技能」目录：排除 model-invocable: false 与用户隐藏掉的技能。 */
export function listSkillCatalog(root: string): SkillDef[] {
  const { hidden } = getSkillPrefs().prefs
  return listSkills(root).filter((skill) => skill.modelInvocable && !hidden.includes(skill.id))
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
    user_invocable: skill.userInvocable,
    model_invocable: skill.modelInvocable,
  }
}
