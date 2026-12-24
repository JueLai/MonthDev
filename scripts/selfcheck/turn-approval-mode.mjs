/**
 * 自检探针：运行中切换本轮审批方式（POST /api/chat/sessions/:id/approval-mode）。
 *
 * 影子实例里没有真实模型可用，所以只断言接口本身的可达性与校验分支：
 * - 非法 approval_mode 被参数校验拦住（400）
 * - 没有进行中回答的会话切换被拒绝（409），不会莫名其妙记下一个开关
 * 真正的「等待审批期间切自动审批」需要真实模型，靠手工验证。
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

function expect(condition, message) {
  if (!condition) fail(message)
}

async function call(method, urlPath, body) {
  const response = await fetch(`${base}${urlPath}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = text
  }
  return { status: response.status, body: payload }
}

const sessionId = 'selfcheck-no-such-session'

const invalid = await call('POST', `/api/chat/sessions/${sessionId}/approval-mode`, {
  approval_mode: 'whatever',
})
expect(
  invalid.status === 400,
  `非法 approval_mode 应返回 400，实际 ${invalid.status} ${JSON.stringify(invalid.body)}`,
)

const idle = await call('POST', `/api/chat/sessions/${sessionId}/approval-mode`, {
  approval_mode: 'auto',
})
expect(
  idle.status === 409,
  `没有进行中回答的会话应返回 409，实际 ${idle.status} ${JSON.stringify(idle.body)}`,
)
expect(
  String(idle.body?.detail ?? idle.body?.message ?? '').includes('没有正在进行的回答'),
  `409 应说明没有进行中的回答，实际 ${JSON.stringify(idle.body)}`,
)

// 缺字段同样被参数校验拦住
const empty = await call('POST', `/api/chat/sessions/${sessionId}/approval-mode`, {})
expect(empty.status === 400, `缺少 approval_mode 应返回 400，实际 ${empty.status}`)

console.log('✓ 运行中切换审批方式接口校验分支正常')
