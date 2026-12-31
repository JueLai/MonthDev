/**
 * 自检探针：技能「内置功能（actions）」约定。
 *
 * 1) GET /api/skills/actions 返回注册表，至少含 compact_context / reload_files / new_session，
 *    每项都有 name 与 description（创建技能的 AI 靠它查可用 id）；
 * 2) GET /api/projects/:id/skills 把技能声明的 actions 透出，未登记的 id 被丢弃、重复项去重；
 * 3) send 默认值：声明了 actions → false（只执行动作、不请求模型），未声明 → true，
 *    显式写 send: true 时以它为准；
 * 4) 内置技能（无 actions）仍然是 send=true，不受影响。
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

// ---------------- 1) 注册表 ----------------
const registry = await ok('GET', '/api/skills/actions')
expect(Array.isArray(registry), `注册表应为数组，实际 ${JSON.stringify(registry)}`)
for (const id of ['compact_context', 'reload_files', 'new_session']) {
  const action = registry.find((item) => item.id === id)
  expect(Boolean(action), `注册表缺少内置动作 ${id}`)
  expect(Boolean(action.name && action.description), `${id} 缺少 name 或 description`)
}

// ---------------- 2) 技能声明解析 ----------------
const name = `自检-技能-${Date.now()}`
const project = await ok('POST', '/api/projects', { name })
const dir = findProjectDir(name)
expect(Boolean(dir), `新建项目没有工作区目录：${name}`)
const skillsDir = path.join(dir, '.monthdev', 'skills')
mkdirSync(skillsDir, { recursive: true })

writeFileSync(
  path.join(skillsDir, 'act.md'),
  [
    '---',
    'id: act-only',
    'name: 动作技能',
    'description: 只执行内置动作。',
    'slash: act',
    'mode: chat',
    'actions: [compact_context, not_registered, compact_context]',
    '---',
    '',
    '说明正文。',
  ].join('\n'),
  'utf8',
)

writeFileSync(
  path.join(skillsDir, 'chat.md'),
  [
    '---',
    'id: plain-chat',
    'name: 普通对话技能',
    'description: 不声明内置动作。',
    'slash: plain',
    'mode: chat',
    '---',
    '',
    '说明正文。',
  ].join('\n'),
  'utf8',
)

writeFileSync(
  path.join(skillsDir, 'mixed.md'),
  [
    '---',
    'id: mixed-send',
    'name: 动作后仍请求模型',
    'description: 显式 send: true。',
    'slash: mixed',
    'mode: chat',
    'actions: [new_session]',
    'send: true',
    '---',
    '',
    '说明正文。',
  ].join('\n'),
  'utf8',
)

const skills = await ok('GET', `/api/projects/${project.id}/skills`)
const byId = new Map(skills.map((skill) => [skill.id, skill]))

const actOnly = byId.get('act-only')
expect(Boolean(actOnly), '未加载到 act-only 技能')
expect(
  JSON.stringify(actOnly.actions) === JSON.stringify(['compact_context']),
  `未登记的 action 应被丢弃、重复项应去重，实际 ${JSON.stringify(actOnly.actions)}`,
)
expect(actOnly.send === false, `声明了 actions 的技能 send 应默认 false，实际 ${actOnly.send}`)

const plain = byId.get('plain-chat')
expect(Boolean(plain), '未加载到 plain-chat 技能')
expect(JSON.stringify(plain.actions) === '[]', `未声明 actions 时应为空数组，实际 ${JSON.stringify(plain.actions)}`)
expect(plain.send === true, `未声明 actions 的技能 send 应默认 true，实际 ${plain.send}`)

const mixed = byId.get('mixed-send')
expect(Boolean(mixed), '未加载到 mixed-send 技能')
expect(mixed.send === true, `显式 send: true 时应为 true，实际 ${mixed.send}`)

// ---------------- 3) 内置技能不受影响 ----------------
const builtin = byId.get('skill-creator')
expect(Boolean(builtin), '内置技能 skill-creator 未加载')
expect(builtin.send === true, `内置技能 send 应为 true，实际 ${builtin.send}`)
expect(JSON.stringify(builtin.actions) === '[]', '内置技能不应声明 actions')
expect(
  builtin.description.includes('技能'),
  `内置技能描述异常：${builtin.description}`,
)

// 清理：删除自检项目
await fetch(`${base}/api/projects/${project.id}`, { method: 'DELETE' })

console.log('✓ 技能内置动作注册表与 actions/send 解析均符合预期')
