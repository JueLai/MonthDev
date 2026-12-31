/**
 * 自检探针：方案 4（命令退出策略与「停止」失效）。
 *
 * 断言四件事：
 * 1. `POST /terminal/sessions/:id/chat/stop` 幂等返回 204，且**不关闭终端**（终端仍在列表里 running）；
 * 2. 单条命令超过 max_wait_seconds 时被 Ctrl+C 打断，返回 interrupted: true，耗时远小于命令本身；
 * 3. 打断之后 Shell 仍可用（紧接着的命令能正常输出）——这正是不能走 `stop`（关终端）的原因；
 * 4. 终端 AI 面板用的 `/run` 也能带 max_wait_seconds，语义与 2 一致。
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

const silent = process.platform === 'win32' ? 'Start-Sleep -Seconds 20' : 'sleep 20'

async function call(method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) fail(`${method} ${path} → ${response.status} ${await response.text()}`)
  return response.status === 204 ? null : response.json()
}

const created = await call('POST', '/api/terminal/sessions', { rows: 24, cols: 100 })
const id = created?.id
if (!id) fail(`创建终端会话失败：${JSON.stringify(created)}`)

try {
  // 1. 没有对话在跑时也返回 204（幂等），终端不能被关掉
  await call('POST', `/api/terminal/sessions/${id}/chat/stop`)
  const listed = await call('GET', '/api/terminal/sessions')
  const mine = (listed ?? []).find((item) => item.id === id)
  if (!mine) fail('chat/stop 之后终端不该被关闭')
  if (mine.state !== 'running') fail(`chat/stop 之后终端应仍为 running：${mine.state}`)

  // 2. 命令超过最长等待 → 写 Ctrl+C，标记 interrupted
  const started = Date.now()
  const result = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: silent,
    wait_seconds: 30,
    max_wait_seconds: 2,
  })
  const elapsed = Date.now() - started
  if (result?.interrupted !== true) fail(`超过最长等待应被中断：${JSON.stringify(result)}`)
  if (elapsed > 15_000) fail(`打断太慢（${elapsed}ms），说明还在死等 wait_seconds`)

  // 3. 被打断后 Shell 还活着，能继续跑命令
  await new Promise((resolve) => setTimeout(resolve, 800))
  const after = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: 'echo probe-after-interrupt',
    wait_seconds: 5,
  })
  if (!String(after?.output ?? '').includes('probe-after-interrupt')) {
    fail(`打断后 Shell 应仍可用：${JSON.stringify(after)}`)
  }
  if (after?.interrupted) fail(`短命令不该被打断：${JSON.stringify(after)}`)

  // 4. 缺省 max_wait_seconds（前端手动运行命令）时正常返回、不误报中断
  const plain = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: 'echo probe-plain',
    wait_seconds: 5,
  })
  if (!String(plain?.output ?? '').includes('probe-plain')) {
    fail(`普通命令输出不对：${JSON.stringify(plain)}`)
  }
  if (plain?.interrupted) fail(`普通命令不该被标记 interrupted：${JSON.stringify(plain)}`)

  console.log('✓ 停止端点幂等且不关终端 / 超限命令被 Ctrl+C 打断 / 打断后 Shell 仍可用')
} finally {
  try {
    await call('DELETE', `/api/terminal/sessions/${id}`)
  } catch {
    // 影子实例随后整体退出
  }
}
