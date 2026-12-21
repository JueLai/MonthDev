/**
 * 终端命令策略：内置硬黑名单 + 全局默认层 + 项目层（.monthdev/agent.json 的 command_policy 段）。
 * 按 Shell 语法拆分复合命令后逐段匹配，黑名单优先于白名单。
 */

import {
  clearProjectCommandPolicy as clearProjectPolicySection,
  readProjectCommandPolicy,
  writeProjectCommandPolicy,
} from '../agentConfig.js'
import { getSetting, setSetting } from '../settings/store.js'

export interface CommandPolicy {
  whitelist: string[]
  blacklist: string[]
}

export interface ProjectCommandPolicyInput extends CommandPolicy {
  /** 是否叠加全局默认层，缺省 true */
  inherit_blacklist?: boolean
}

export interface CommandPolicyDetail extends CommandPolicy {
  hard_blacklist: string[]
  /** 项目层是否叠加全局默认层（全局作用域下恒为 true） */
  inherit_blacklist: boolean
  global: CommandPolicy
  project: { whitelist: string[]; blacklist: string[]; inherit_blacklist: boolean; is_custom: boolean }
}

export interface CommandPolicyCheck {
  /** allow：命中白名单，可跳过审批；deny：直接拒绝；default：按原有审批流程处理 */
  decision: 'allow' | 'deny' | 'default'
  reason: string
  pattern: string
  scope: 'hard' | 'blacklist' | 'whitelist' | ''
}

const POLICY_KEY = 'terminal.command_policy'
const MAX_PATTERNS = 200
const MAX_PATTERN_LENGTH = 200

/** 内置硬黑名单：无法通过配置放行，命中即拒绝。 */
export const HARD_BLACKLIST = [
  'rm -rf /',
  'rm -rf /*',
  'rm -rf ~',
  'rm -rf ~/*',
  'rm -rf .',
  'rm -fr /',
  'rm -fr /*',
  'rm -rf c:\\',
  'del /f /s /q c:\\',
  'rmdir /s /q c:\\',
  'mkfs*',
  'dd if=* of=/dev/*',
  'format',
  'shutdown',
  'reboot',
  'poweroff',
  'halt',
  'init 0',
  'init 6',
  'chmod -r 777 /',
  'chmod -r 777 /*',
  'remove-item -recurse -force c:\\',
]

const WRAPPERS = new Set([
  'sudo',
  'doas',
  'env',
  'command',
  'nohup',
  'time',
  'exec',
  'runas',
  'call',
  'iex',
  'invoke-expression',
])

/** 带参数的包装命令开关，剥离时需要连带跳过其参数。 */
const WRAPPER_VALUE_FLAGS = new Set(['-u', '-g', '-h', '-p', '-c', '-t', '-d', '-r'])

/** 拆分复合命令：; | || && 换行、子 shell 括号与反引号、$() 都为分隔点。 */
function splitSegments(command: string): string[] {
  const segments: string[] = []
  let current = ''
  let quote = ''

  const flush = (): void => {
    const text = current.trim()
    if (text) segments.push(text)
    current = ''
  }

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index] ?? ''
    if (quote) {
      current += char
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    if (char === '`') {
      flush()
      continue
    }
    if (char === '$' && command[index + 1] === '(') {
      flush()
      index += 1
      continue
    }
    if (';|&\n\r(){}'.includes(char)) {
      flush()
      continue
    }
    current += char
  }
  flush()
  return segments
}

function stripWrapperArgs(text: string): string {
  let rest = text.trim()
  while (rest.startsWith('-')) {
    const space = rest.search(/\s/)
    const token = space === -1 ? rest : rest.slice(0, space)
    rest = space === -1 ? '' : rest.slice(space + 1).trim()
    if (WRAPPER_VALUE_FLAGS.has(token.toLowerCase()) && rest) {
      const nextSpace = rest.search(/\s/)
      rest = nextSpace === -1 ? '' : rest.slice(nextSpace + 1).trim()
    }
  }
  return rest
}

/** 去掉前导子 shell 括号、环境变量赋值与 sudo 等包装命令，得到真正的命令主体。 */
function cleanSegment(raw: string): string {
  let text = raw.trim().replace(/^[({]+/, '').trim()
  let changed = true
  while (changed && text) {
    changed = false
    const assign = /^[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+/.exec(text)
    if (assign && assign[0].length < text.length) {
      text = text.slice(assign[0].length).trim()
      changed = true
      continue
    }
    const space = text.search(/\s/)
    const first = (space === -1 ? text : text.slice(0, space)).toLowerCase()
    if (WRAPPERS.has(first)) {
      const rest = space === -1 ? '' : text.slice(space + 1).trim()
      const next = stripWrapperArgs(rest)
      if (next) {
        text = next
        changed = true
      }
    }
  }
  return text.replace(/\s+/g, ' ').trim()
}

/** 模式按空白分词，* 为通配符，例如 `npm run *`、`git push --force`。 */
function tokenRegExp(token: string): string {
  return token
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
}

function patternRegExp(pattern: string): RegExp | null {
  const tokens = pattern.trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return null
  const source = tokens.map(tokenRegExp).join('\\s+')
  return new RegExp(`^${source}(?:$|\\s)`, 'i')
}

function normalizePatterns(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : []
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const pattern = item.trim().replace(/\s+/g, ' ')
    if (!pattern || pattern.length > MAX_PATTERN_LENGTH) continue
    const key = pattern.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(pattern)
    if (result.length >= MAX_PATTERNS) break
  }
  return result
}

export function getCommandPolicy(): CommandPolicy {
  const raw = getSetting(POLICY_KEY)
  if (!raw) return { whitelist: [], blacklist: [] }
  try {
    const parsed = JSON.parse(raw) as Partial<CommandPolicy>
    return {
      whitelist: normalizePatterns(parsed.whitelist),
      blacklist: normalizePatterns(parsed.blacklist),
    }
  } catch {
    return { whitelist: [], blacklist: [] }
  }
}

/** 全局默认层命令策略（不含项目层）。 */
export function getGlobalCommandPolicy(): CommandPolicy {
  return getCommandPolicy()
}

/** 生效命令策略：项目层存在时按「项目 whitelist ∪（inherit ? 全局 whitelist）」合并。 */
export function getEffectiveCommandPolicy(projectId = ''): CommandPolicy {
  const global = getGlobalCommandPolicy()
  if (!projectId) return global
  const project = readProjectCommandPolicy(projectId)
  if (!project) return global
  const inherit = project.inherit_blacklist
  return {
    whitelist: normalizePatterns([
      ...project.whitelist,
      ...(inherit ? global.whitelist : []),
    ]),
    blacklist: normalizePatterns([
      ...project.blacklist,
      ...(inherit ? global.blacklist : []),
    ]),
  }
}

/** 给界面用的命令策略详情：生效值 + 全局层 + 项目层。 */
export function describeCommandPolicy(projectId = ''): CommandPolicyDetail {
  const global = getGlobalCommandPolicy()
  const project = projectId ? readProjectCommandPolicy(projectId) : null
  const effective = getEffectiveCommandPolicy(projectId)
  return {
    whitelist: effective.whitelist,
    blacklist: effective.blacklist,
    hard_blacklist: HARD_BLACKLIST,
    inherit_blacklist: project ? project.inherit_blacklist : true,
    global,
    project: project
      ? {
          whitelist: project.whitelist,
          blacklist: project.blacklist,
          inherit_blacklist: project.inherit_blacklist,
          is_custom: true,
        }
      : { whitelist: [], blacklist: [], inherit_blacklist: true, is_custom: false },
  }
}

/** 保存全局默认层命令策略。 */
export function saveCommandPolicy(input: Partial<CommandPolicy>): CommandPolicy {
  const policy: CommandPolicy = {
    whitelist: normalizePatterns(input.whitelist),
    blacklist: normalizePatterns(input.blacklist),
  }
  setSetting(POLICY_KEY, JSON.stringify(policy))
  return policy
}

/** 保存项目级命令策略（写 .monthdev/agent.json 的 command_policy 段）。 */
export function saveProjectCommandPolicy(
  projectId: string,
  input: Partial<ProjectCommandPolicyInput>
): CommandPolicyDetail {
  writeProjectCommandPolicy(projectId, {
    whitelist: input.whitelist,
    blacklist: input.blacklist,
    inherit_blacklist: input.inherit_blacklist,
  })
  return describeCommandPolicy(projectId)
}

/** 删除项目级命令策略（恢复为继承全局）。 */
export function clearProjectCommandPolicy(projectId: string): CommandPolicyDetail {
  clearProjectPolicySection(projectId)
  return describeCommandPolicy(projectId)
}

/** 校验一条完整命令；复合命令逐段检查，任一段命中黑名单即拒绝。带 projectId 时叠加项目层策略。 */
export function checkCommandPolicy(
  command: string,
  options: { projectId?: string } = {}
): CommandPolicyCheck {
  const cleaned = splitSegments(command).map(cleanSegment).filter(Boolean)
  if (!cleaned.length) {
    return { decision: 'default', reason: '', pattern: '', scope: '' }
  }

  const policy = getEffectiveCommandPolicy(options.projectId ?? '')
  const denyRules: Array<{ pattern: string; scope: 'hard' | 'blacklist' }> = [
    ...HARD_BLACKLIST.map((pattern) => ({ pattern, scope: 'hard' as const })),
    ...policy.blacklist.map((pattern) => ({ pattern, scope: 'blacklist' as const })),
  ]
  for (const rule of denyRules) {
    const regex = patternRegExp(rule.pattern)
    if (!regex) continue
    if (cleaned.some((segment) => regex.test(segment))) {
      return {
        decision: 'deny',
        scope: rule.scope,
        pattern: rule.pattern,
        reason:
          rule.scope === 'hard'
            ? `命中内置禁止命令「${rule.pattern}」`
            : `命中命令黑名单「${rule.pattern}」`,
      }
    }
  }

  if (policy.whitelist.length) {
    const whitelistRegex = policy.whitelist
      .map((pattern) => ({ pattern, regex: patternRegExp(pattern) }))
      .filter((item): item is { pattern: string; regex: RegExp } => Boolean(item.regex))
    const matched: string[] = []
    const allAllowed = cleaned.every((segment) => {
      const hit = whitelistRegex.find((item) => item.regex.test(segment))
      if (!hit) return false
      if (!matched.includes(hit.pattern)) matched.push(hit.pattern)
      return true
    })
    if (allAllowed) {
      return {
        decision: 'allow',
        scope: 'whitelist',
        pattern: matched[0] ?? '',
        reason: '命中命令白名单，已自动放行',
      }
    }
  }

  return { decision: 'default', reason: '', pattern: '', scope: '' }
}
