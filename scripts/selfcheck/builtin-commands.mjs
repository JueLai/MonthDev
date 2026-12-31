/**
 * 自检探针：内置指令与技能分开（不再混用）。
 *
 * 1) GET /api/chat/commands 返回内置指令注册表，至少含 compact_context / reload_files / new_session，
 *    每项都有 name / slash / description；
 * 2) 旧的 GET /api/skills/actions 已下线（404）；
 * 3) 技能摘要不再带 actions / send 字段，即使技能文件里写了也会被忽略（仍能正常加载）；
 * 4) 内置技能 skill-creator 正常加载、且不再声明动作；
 * 5) 技能可见性：frontmatter 的 user-invocable / model-invocable 透到技能摘要，
 *    GET/PUT /api/settings/skill-prefs 能往返，冲突状态收敛（hidden 胜过 typedOnly / pinned），
 *    过期基线（updated_at 比库里旧）的写入被丢弃并交回库里的最新值。
 */

import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const base = (process.env.MD_BASE_URL || '').replace(/\/+$/, '')
if (!base) {
  console.error('缺少 MD_BASE_URL')
  process.exit(1)
}

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

function expect(condition, message) {
  if (!condition) fail(message)
}

async function ok(method, urlPath, body) {
  const response = await fetch(`${base}${urlPath}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  if (response.status >= 400) {
    throw new Error(`${method} ${urlPath} → ${response.status} ${text}`)
  }
  return text ? JSON.parse(text) : null
}

// 影子实例的工作区在临时目录里（<tmp>/monthdev-selfcheck-xxxx/workspace），按项目名定位
function findProjectDir(name) {
  for (const entry of readdirSync(os.tmpdir())) {
    if (!entry.startsWith('monthdev-selfcheck-')) continue
    const dir = path.join(os.tmpdir(), entry, 'workspace', name)
    try {
      if (readdirSync(dir)) return dir
    } catch {
      // 目录不存在，继续找
    }
  }
  return ''
}

// ---------------- 1) 内置指令注册表 ----------------
const commands = await ok('GET', '/api/chat/commands')
expect(Array.isArray(commands), `内置指令注册表应为数组，实际 ${JSON.stringify(commands)}`)
const expected = [
  ['compact_context', 'compact'],
  ['reload_files', 'reload'],
  ['new_session', 'new'],
]
for (const [id, slash] of expected) {
  const command = commands.find((item) => item.id === id)
  expect(Boolean(command), `注册表缺少内置指令 ${id}`)
  expect(
    Boolean(command.name && command.slash && command.description),
    `${id} 缺少 name / slash / description`,
  )
  expect(command.slash === slash, `${id} 的斜杠名应为 ${slash}，实际 ${command.slash}`)
}

// ---------------- 2) 旧的动作注册表已下线 ----------------
const legacy = await fetch(`${base}/api/skills/actions`)
expect(legacy.status === 404, `GET /api/skills/actions 应已下线，实际状态 ${legacy.status}`)

// ---------------- 3) 技能不再解析 actions / send ----------------
const name = `自检-内置指令-${Date.now()}`
const project = await ok('POST', '/api/projects', { name })
const dir = findProjectDir(name)
expect(Boolean(dir), `新建项目没有工作区目录：${name}`)
const skillsDir = path.join(dir, '.monthdev', 'skills')
mkdirSync(skillsDir, { recursive: true })

// 旧写法：带 actions / send，应被忽略（告警）而非报错
writeFileSync(
  path.join(skillsDir, 'legacy.md'),
  [
    '---',
    'id: legacy-actions',
    'name: 旧写法技能',
    'description: 声明了已废弃的 actions / send。',
    'slash: legacy',
    'mode: chat',
    'actions: [compact_context]',
    'send: false',
    '---',
    '',
    '说明正文。',
  ].join('\n'),
  'utf8',
)

// 新写法：普通对话技能
writeFileSync(
  path.join(skillsDir, 'plain.md'),
  [
    '---',
    'id: plain-chat',
    'name: 普通对话技能',
    'description: 不带任何动作声明。',
    'slash: plain',
    'mode: chat',
    '---',
    '',
    '说明正文。',
  ].join('\n'),
  'utf8',
)

const skills = await ok('GET', `/api/projects/${project.id}/skills`)
const byId = new Map(skills.map((skill) => [skill.id, skill]))

const legacySkill = byId.get('legacy-actions')
expect(Boolean(legacySkill), '带废弃字段的技能应仍能加载（字段被忽略）')
expect(
  !('actions' in legacySkill) && !('send' in legacySkill),
  `技能摘要不应再带 actions / send，实际 ${JSON.stringify(Object.keys(legacySkill))}`,
)

const plain = byId.get('plain-chat')
expect(Boolean(plain), '未加载到 plain-chat 技能')
expect(
  !('actions' in plain) && !('send' in plain),
  `技能摘要不应再带 actions / send，实际 ${JSON.stringify(Object.keys(plain))}`,
)

// 内置指令与技能不重名：重名的技能仍会加载，但输入斜杠指令优先执行内置指令（前端行为）
writeFileSync(
  path.join(skillsDir, 'clash.md'),
  [
    '---',
    'id: clash-slash',
    'name: 与内置指令重名',
    'description: slash 与 /compact 重名。',
    'slash: compact',
    'mode: chat',
    '---',
    '',
    '说明正文。',
  ].join('\n'),
  'utf8',
)
const withClash = await ok('GET', `/api/projects/${project.id}/skills`)
expect(
  withClash.some((skill) => skill.id === 'clash-slash'),
  '与内置指令重名的技能仍应加载（重名只在输入时告警）',
)

// ---------------- 4) 内置技能不受影响 ----------------
const builtin = byId.get('skill-creator')
expect(Boolean(builtin), '内置技能 skill-creator 未加载')
expect(
  !('actions' in builtin) && !('send' in builtin),
  `内置技能不应带 actions / send，实际 ${JSON.stringify(Object.keys(builtin))}`,
)
expect(builtin.description.includes('技能'), `内置技能描述异常：${builtin.description}`)

// ---------------- 5) 技能可见性：frontmatter 开关与偏好接口 ----------------
writeFileSync(
  path.join(skillsDir, 'hidden-flags.md'),
  [
    '---',
    'id: manual-only',
    'name: 只给模型用的技能',
    'description: 不进斜杠菜单，但仍在可用技能清单里。',
    'slash: manual',
    'mode: chat',
    'user-invocable: false',
    '---',
    '',
    '说明正文。',
  ].join('\n'),
  'utf8',
)
writeFileSync(
  path.join(skillsDir, 'model-off.md'),
  [
    '---',
    'id: manual-only-model-off',
    'name: 不列入提示词目录',
    'description: 模型看不到，只能用户手敲。',
    'slash: manual2',
    'mode: chat',
    'model-invocable: false',
    '---',
    '',
    '说明正文。',
  ].join('\n'),
  'utf8',
)

const flagged = await ok('GET', `/api/projects/${project.id}/skills`)
const flaggedById = new Map(flagged.map((skill) => [skill.id, skill]))
expect(
  plain.user_invocable === true && plain.model_invocable === true,
  `默认两个可见性开关都应为 true，实际 ${JSON.stringify(plain)}`,
)
expect(
  flaggedById.get('manual-only')?.user_invocable === false,
  `user-invocable: false 未透到摘要：${JSON.stringify(flaggedById.get('manual-only'))}`,
)
expect(
  flaggedById.get('manual-only-model-off')?.model_invocable === false,
  `model-invocable: false 未透到摘要：${JSON.stringify(flaggedById.get('manual-only-model-off'))}`,
)

// 偏好接口：默认空列表
const initial = await ok('GET', '/api/settings/skill-prefs')
expect(
  Array.isArray(initial.prefs?.hidden) &&
    Array.isArray(initial.prefs?.typedOnly) &&
    Array.isArray(initial.prefs?.pinned),
  `GET /api/settings/skill-prefs 结构异常：${JSON.stringify(initial)}`,
)

// 写入：去重 + 冲突收敛（同一 id 既 hidden 又 pinned → 只留在 hidden）
const saved = await ok('PUT', '/api/settings/skill-prefs', {
  patch: {
    hidden: ['plain-chat', 'plain-chat'],
    typedOnly: ['plain-chat', 'legacy-actions'],
    pinned: ['plain-chat', 'clash-slash'],
  },
  updated_at: '',
})
expect(saved.applied === true, `首次写入应生效：${JSON.stringify(saved)}`)
expect(
  JSON.stringify(saved.prefs.hidden) === JSON.stringify(['plain-chat']),
  `hidden 未去重：${JSON.stringify(saved.prefs.hidden)}`,
)
expect(
  !saved.prefs.typedOnly.includes('plain-chat') && !saved.prefs.pinned.includes('plain-chat'),
  `被隐藏的技能不应同时出现在 typedOnly / pinned：${JSON.stringify(saved.prefs)}`,
)
expect(
  saved.prefs.typedOnly.includes('legacy-actions') && saved.prefs.pinned.includes('clash-slash'),
  `typedOnly / pinned 丢值：${JSON.stringify(saved.prefs)}`,
)
expect(Boolean(saved.updated_at), `写入后应带上 updated_at：${JSON.stringify(saved)}`)

// 过期基线：库里更新时间比基线新，本次覆盖被丢弃并回交库里最新值
const stale = await ok('PUT', '/api/settings/skill-prefs', {
  patch: { hidden: [] },
  updated_at: '2000-01-01T00:00:00.000Z',
})
expect(stale.applied === false, `过期基线应被丢弃：${JSON.stringify(stale)}`)
expect(
  JSON.stringify(stale.prefs.hidden) === JSON.stringify(['plain-chat']),
  `丢弃后应回交库里最新值：${JSON.stringify(stale.prefs)}`,
)

// 隐藏的技能仍在 /skills 列表里（前端靠它做管理面板），只是不改技能本身
const afterPrefs = await ok('GET', `/api/projects/${project.id}/skills`)
expect(
  afterPrefs.some((skill) => skill.id === 'plain-chat'),
  '隐藏偏好不应让技能从项目技能列表里消失（管理面板还需要看到它）',
)

// 清理：删项目 + 把偏好恢复默认，避免污染影子实例的 app_settings
await ok('PUT', '/api/settings/skill-prefs', {
  patch: { hidden: [], typedOnly: [], pinned: [] },
  updated_at: saved.updated_at,
})
await fetch(`${base}/api/projects/${project.id}`, { method: 'DELETE' })

console.log('✓ 内置指令注册表、技能字段分离与技能可见性偏好均符合预期')
