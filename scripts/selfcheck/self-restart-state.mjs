/**
 * 自检探针：自举重启状态 /api/self/status 的形状与「排队」语义。
 *
 * 断言四件事：
 * 1. 空闲时 restart_pending=false、restart_stage='idle'、blocking 为空数组；
 * 2. 影子实例不是监督模式：supervised=false，POST /api/self/restart 被挡成 400，
 *    不会真的把实例重启掉（后面还能继续访问）；
 * 3. 状态字段类型稳定（前端遮罩靠 restart_stage 区分「排队中」与「正在重启」）；
 * 4. 干扰字段不会污染 blocking（它必须是字符串数组）。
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

async function call(path) {
  const response = await fetch(`${base}${path}`)
  if (!response.ok) fail(`GET ${path} → ${response.status} ${await response.text()}`)
  return response.json()
}

const status = await call('/api/self/status')
if (status.supervised !== false) fail(`影子实例不该是监督模式，实际 supervised=${status.supervised}`)
if (status.restart_pending !== false) fail(`空闲时 restart_pending 应为 false，实际 ${status.restart_pending}`)
if (status.restart_stage !== 'idle') fail(`空闲时 restart_stage 应为 idle，实际 ${status.restart_stage}`)
if (!Array.isArray(status.blocking)) fail(`blocking 应为数组，实际 ${JSON.stringify(status.blocking)}`)
if (status.blocking.length !== 0) fail(`空闲时 blocking 应为空，实际 ${JSON.stringify(status.blocking)}`)

// 非监督模式下手动重启必须被挡掉：否则探针会把影子实例重启到一半
const restart = await fetch(`${base}/api/self/restart`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{}',
})
if (restart.ok) fail(`非监督模式的 POST /api/self/restart 期望被拒，实际 ${restart.status}`)
if (restart.status !== 400) fail(`非监督模式的手动重启应返回 400，实际 ${restart.status}`)

// 被拒之后状态仍应保持空闲（没留下排队残渣）
const after = await call('/api/self/status')
if (after.restart_pending !== false || after.restart_stage !== 'idle') {
  fail(`被拒后状态应仍为 idle，实际 ${JSON.stringify(after)}`)
}

console.log('[通过] 自举重启状态：空闲=idle / blocking=[] / 非监督模式手动重启被拒')
