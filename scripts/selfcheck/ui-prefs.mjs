/**
 * 自检探针：界面偏好（IDE 配置）的 /api/settings/ui-prefs 读写语义。
 *
 * 断言五件事：
 * 1. 空库时 GET 返回默认值（控制台默认不显示 Agent 终端、对话字号 13、工具卡片仅写入类展开）且 updated_at 为空串；
 * 2. PUT 局部更新只改带上的字段，返回 applied=true 与新的 updated_at；
 * 3. 未知字段被白名单丢弃，不会落库；
 * 4. 越界字号 / 非法枚举值被 schema 挡成 400（不会写进库，也不会连带改掉其它字段）；
 * 5. 用过期基线（baseline 早于库里 updated_at）写入会被放弃，返回库里最新值。
 */

const base = (process.env.MD_BASE_URL || '').replace(/\/+$/, '')
if (!base) {
  console.error('缺少 MD_BASE_URL')
  process.exit(1)
}

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

async function call(method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) fail(`${method} ${path} → ${response.status} ${await response.text()}`)
  return response.json()
}

/** 期望被拒的请求：只要求非 2xx，用来验证入参校验 */
async function expectRejected(method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (response.ok) fail(`${method} ${path} 期望被拒，实际 ${response.status} ${await response.text()}`)
}

const path = '/api/settings/ui-prefs'

const initial = await call('GET', path)
if (typeof initial?.prefs?.showAgentTerminals !== 'boolean') {
  fail(`默认值缺少 showAgentTerminals：${JSON.stringify(initial)}`)
}
if (initial.prefs.showAgentTerminals !== false) {
  fail(`默认应关闭「控制台显示 Agent 终端」，实际 ${JSON.stringify(initial.prefs)}`)
}
if (initial.prefs.chatFontSize !== 13) {
  fail(`默认对话字号应为 13，实际 ${JSON.stringify(initial.prefs)}`)
}
if (initial.prefs.toolBlockExpand !== 'writes') {
  fail(`工具卡片默认应只展开写入类（writes），实际 ${JSON.stringify(initial.prefs)}`)
}

const saved = await call('PUT', path, { patch: { showAgentTerminals: true }, updated_at: '' })
if (saved.applied !== true) fail(`首次写入应被接受：${JSON.stringify(saved)}`)
if (saved.prefs.showAgentTerminals !== true) fail(`写入后应为 true：${JSON.stringify(saved.prefs)}`)
if (saved.prefs.chatFontSize !== 13) fail(`没带上的字段应保持默认 13：${JSON.stringify(saved.prefs)}`)
if (!saved.updated_at) fail('写入后 updated_at 不应为空')

// 未知字段（比如有人想顺手塞个密钥）必须被丢弃
const withUnknown = await call('PUT', path, {
  patch: { showAgentTerminals: true, apiKey: 'sk-should-be-dropped' },
  updated_at: saved.updated_at,
})
if ('apiKey' in withUnknown.prefs) fail(`未知字段没被丢弃：${JSON.stringify(withUnknown.prefs)}`)
if (withUnknown.applied !== true) fail(`带当前基线写入应被接受：${JSON.stringify(withUnknown)}`)

// 越界字号：schema 直接挡成 400，库里保持原样
await expectRejected('PUT', path, { patch: { chatFontSize: 99 }, updated_at: withUnknown.updated_at })
const afterBad = await call('GET', path)
if (afterBad.prefs.chatFontSize !== 13) fail(`越界写入后字号应仍为 13：${JSON.stringify(afterBad.prefs)}`)
if (afterBad.prefs.showAgentTerminals !== true) {
  fail(`越界写入不该影响其它字段：${JSON.stringify(afterBad.prefs)}`)
}

// 正常字号：局部更新只改带上的字段
const resized = await call('PUT', path, {
  patch: { chatFontSize: 16 },
  updated_at: afterBad.updated_at,
})
if (resized.applied !== true) fail(`字号更新应被接受：${JSON.stringify(resized)}`)
if (resized.prefs.chatFontSize !== 16) fail(`字号应写为 16：${JSON.stringify(resized.prefs)}`)
if (resized.prefs.showAgentTerminals !== true) {
  fail(`未带上的字段应保持不变：${JSON.stringify(resized.prefs)}`)
}

// 过期基线：模拟另一个旧页面把值改回去，应被放弃并返回库里最新值
const stale = await call('PUT', path, {
  patch: { showAgentTerminals: false, chatFontSize: 11 },
  updated_at: '2000-01-01T00:00:00.000Z',
})
if (stale.applied !== false) fail(`过期基线写入应被放弃：${JSON.stringify(stale)}`)
if (stale.prefs.showAgentTerminals !== true) {
  fail(`放弃后应返回库里最新值：${JSON.stringify(stale.prefs)}`)
}
if (stale.prefs.chatFontSize !== 16) fail(`放弃后字号应为库里值 16：${JSON.stringify(stale.prefs)}`)

const after = await call('GET', path)
if (after.prefs.showAgentTerminals !== true) fail(`库里应保持 true：${JSON.stringify(after)}`)
if (after.prefs.chatFontSize !== 16) fail(`库里字号应保持 16：${JSON.stringify(after)}`)
if (after.prefs.toolBlockExpand !== 'writes') {
  fail(`未改动的展开策略应保持默认 writes：${JSON.stringify(after.prefs)}`)
}

// 工具卡片展开策略：三选一枚举，可写到 all / none
const expandedAll = await call('PUT', path, {
  patch: { toolBlockExpand: 'all' },
  updated_at: after.updated_at,
})
if (expandedAll.applied !== true) fail(`展开策略更新应被接受：${JSON.stringify(expandedAll)}`)
if (expandedAll.prefs.toolBlockExpand !== 'all') {
  fail(`展开策略应写为 all：${JSON.stringify(expandedAll.prefs)}`)
}
if (expandedAll.prefs.chatFontSize !== 16) {
  fail(`只改展开策略不该动字号：${JSON.stringify(expandedAll.prefs)}`)
}

const collapsedAll = await call('PUT', path, {
  patch: { toolBlockExpand: 'none' },
  updated_at: expandedAll.updated_at,
})
if (collapsedAll.prefs.toolBlockExpand !== 'none') {
  fail(`展开策略应写为 none：${JSON.stringify(collapsedAll.prefs)}`)
}

// 枚举之外的取值：schema 直接挡成 400，库里保持 none
await expectRejected('PUT', path, {
  patch: { toolBlockExpand: 'everything' },
  updated_at: collapsedAll.updated_at,
})
const afterBadMode = await call('GET', path)
if (afterBadMode.prefs.toolBlockExpand !== 'none') {
  fail(`非法展开策略不应落库：${JSON.stringify(afterBadMode.prefs)}`)
}

console.log(
  '✓ ui-prefs 默认值 / 局部更新 / 白名单 / 越界与非法枚举拒绝 / 过期基线放弃 均符合预期',
)
