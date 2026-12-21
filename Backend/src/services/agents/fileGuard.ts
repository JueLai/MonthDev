/**
 * 文件写入保护：全局默认层存在 app_settings['fs.write_guard']，项目层存在 .monthdev/agent.json 的 file_guard 段。
 * 与内置的 isSensitive() 一起构成"只能收紧不能放宽"的下限：deny 命中即拒绝写入，allow 是 deny 内部的例外。
 */

import {
  clearProjectFileGuard,
  readProjectFileGuard,
  writeProjectFileGuard,
} from '../agentConfig.js'
import { getSetting, setSetting } from '../settings/store.js'
import { globToRegExp } from './toolsWorkspace.js'

export interface FileGuardPolicy {
  /** 命中即拒绝写入的 glob 列表 */
  deny: string[]
  /** deny 内部的例外 glob 列表 */
  allow: string[]
}

export interface FileGuardDetail extends FileGuardPolicy {
  global: FileGuardPolicy
  project: FileGuardPolicy & { is_custom: boolean }
}

export interface FileGuardCheck {
  /** 命中 deny 且未被 allow 反悔时为 true */
  denied: boolean
  reason: string
  pattern: string
  /** 命中的层：global / project；空串表示未命中 */
  scope: 'global' | 'project' | ''
  /** 反悔命中的例外 glob；空串表示没有 */
  allowed_by: string
}

const SETTING_KEY = 'fs.write_guard'
const MAX_PATTERNS = 200
const MAX_PATTERN_LENGTH = 200

function normalizeList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const text = String(item ?? '')
      .trim()
      .slice(0, MAX_PATTERN_LENGTH)
    const key = text.toLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    result.push(text)
    if (result.length >= MAX_PATTERNS) break
  }
  return result
}

/** 读取全局默认文件写入保护；未配置时返回空列表（仅受内置敏感文件规则约束）。 */
export function getGlobalFileGuard(): FileGuardPolicy {
  const raw = getSetting(SETTING_KEY)
  if (!raw) return { deny: [], allow: [] }
  try {
    const data = JSON.parse(raw) as { deny?: unknown; allow?: unknown }
    return { deny: normalizeList(data.deny), allow: normalizeList(data.allow) }
  } catch {
    return { deny: [], allow: [] }
  }
}

/** 保存全局默认文件写入保护，返回规范化后的结果。 */
export function saveGlobalFileGuard(policy: FileGuardPolicy): FileGuardPolicy {
  const next: FileGuardPolicy = {
    deny: normalizeList(policy.deny),
    allow: normalizeList(policy.allow),
  }
  setSetting(SETTING_KEY, JSON.stringify(next))
  return next
}

/** 生效文件写入保护：全局层 ∪ 项目层（deny 与 allow 都取并集）。 */
export function getEffectiveFileGuard(projectId = ''): FileGuardPolicy {
  const global = getGlobalFileGuard()
  const project = projectId ? readProjectFileGuard(projectId) : null
  if (!project) return global
  return {
    deny: normalizeList([...global.deny, ...project.deny]),
    allow: normalizeList([...global.allow, ...project.allow]),
  }
}

/** 给界面用的文件写入保护详情：生效值 + 全局层 + 项目层。 */
export function describeFileGuard(projectId = ''): FileGuardDetail {
  const global = getGlobalFileGuard()
  const project = projectId ? readProjectFileGuard(projectId) : null
  const effective = getEffectiveFileGuard(projectId)
  return {
    deny: effective.deny,
    allow: effective.allow,
    global,
    project: project
      ? { deny: project.deny, allow: project.allow, is_custom: true }
      : { deny: [], allow: [], is_custom: false },
  }
}

/** 保存项目级文件写入保护（写 .monthdev/agent.json 的 file_guard 段）。 */
export function saveProjectFileGuard(
  projectId: string,
  policy: FileGuardPolicy
): FileGuardDetail {
  writeProjectFileGuard(projectId, { deny: policy.deny, allow: policy.allow })
  return describeFileGuard(projectId)
}

/** 删除项目级文件写入保护（恢复为继承全局）。 */
export function clearProjectFileGuardOverride(projectId: string): FileGuardDetail {
  clearProjectFileGuard(projectId)
  return describeFileGuard(projectId)
}

/** glob 匹配：`**\/x` 额外按"任意目录（含根目录）"匹配，`dir/**` 额外匹配目录本身。 */
function matchGlob(glob: string, relative: string): boolean {
  const target = relative.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!target) return false
  try {
    if (globToRegExp(glob).test(target)) return true
    if (glob.startsWith('**/') && globToRegExp(glob.slice(3)).test(target)) return true
    if (glob.endsWith('/**') && globToRegExp(glob.slice(0, -3)).test(target)) return true
  } catch {
    return false
  }
  return false
}

/**
 * 写入前校验：命中 deny 且没有被 allow 反悔时拒绝。
 * 内置 isSensitive() 由调用方（工具层）先检查，这里只管可配置的 glob 层。
 */
export function checkFileWrite(projectId: string, relativePath: string): FileGuardCheck {
  const relative = String(relativePath ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
  if (!relative) return { denied: false, reason: '', pattern: '', scope: '', allowed_by: '' }

  const global = getGlobalFileGuard()
  const project = projectId ? readProjectFileGuard(projectId) : null
  const layers: Array<{ scope: 'global' | 'project'; patterns: string[] }> = [
    { scope: 'project', patterns: project?.deny ?? [] },
    { scope: 'global', patterns: global.deny },
  ]

  for (const layer of layers) {
    for (const pattern of layer.patterns) {
      if (!matchGlob(pattern, relative)) continue
      const allowList = normalizeList([...(project?.allow ?? []), ...global.allow])
      const exempt = allowList.find((item) => matchGlob(item, relative))
      if (exempt) {
        return { denied: false, reason: '', pattern, scope: layer.scope, allowed_by: exempt }
      }
      return {
        denied: true,
        reason:
          layer.scope === 'project'
            ? `命中本项目文件写入黑名单「${pattern}」`
            : `命中全局文件写入黑名单「${pattern}」`,
        pattern,
        scope: layer.scope,
        allowed_by: '',
      }
    }
  }
  return { denied: false, reason: '', pattern: '', scope: '', allowed_by: '' }
}
