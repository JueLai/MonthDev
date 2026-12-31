/**
 * 自检探针：方案 4（命令退出策略与「停止」失效）。
 *
 * 断言六件事：
 * 1. `POST /terminal/sessions/:id/chat/stop` 幂等返回 204，且**不关闭终端**（终端仍在列表里 running）；
 * 2. 单条命令超过 max_wait_seconds 时被 Ctrl+C 打断，返回 interrupted: true，耗时远小于命令本身；
 * 3. 打断之后 Shell 仍可用（紧接着的命令能正常输出）——这正是不能走 `stop`（关终端）的原因；
 * 4. 终端 AI 面板用的 `/run` 也能带 max_wait_seconds，语义与 2 一致；
 * 5. 程序自己吃掉 Ctrl+C（忽略 SIGINT）时，打断会升级成强杀子进程，Shell 仍回到提示符；
 * 6. 停止端点能打断正在跑的长命令（终端 AI 面板「停止」按钮的真实路径）：
 *    像 `pg_ctl -w start` 那样「启动器 + 脱钩子进程」的命令，停止后启动器与子进程都得消失，
 *    同一条命令里排在后面的语句也不能再跑。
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
/**
 * pg_ctl 式夹具：启动器收到 Ctrl+C 不退出，它拉起的子进程是脱钩的（Ctrl+C 到不了），
 * 只写 Ctrl+C 停不掉，必须升级成强杀进程树。
 */
const projectRoot = String(process.env.MD_PROJECT_ROOT || '').replace(/\\/g, '/')
const stubborn = `node "${projectRoot}/scripts/selfcheck/fixtures/pg-like-launcher.mjs"`
/** 比「Ctrl+C → 强杀」的兜底窗口（2s）多等一会儿 */
const ESCALATE_WAIT_MS = 4_000

/** 从终端尾部找出夹具打印的脱钩子进程 pid（取最后一次，前面几轮的记录还在回落缓冲区里）。 */
async function childPidOf(id) {
  const tail = await call('GET', `/api/terminal/sessions/${id}/tail?lines=60`)
  const matches = [...(tail?.lines ?? []).join('\n').matchAll(/pg-like: 子进程 pid=(\d+)/g)]
  return matches.length ? Number(matches.at(-1)[1]) : 0
}

/** 进程是否还活着。 */
function alive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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

  // 5. 程序吃掉 Ctrl+C：打断必须升级成强杀，否则这条命令会一直挂在终端里
  const stubbornResult = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: stubborn,
    wait_seconds: 30,
    max_wait_seconds: 2,
  })
  if (stubbornResult?.interrupted !== true) {
    fail(`不懂 Ctrl+C 的长命令也应被标记 interrupted：${JSON.stringify(stubbornResult)}`)
  }
  const detachedPid = await childPidOf(id)
  if (!detachedPid) fail('夹具应打印脱钩子进程的 pid')
  await sleep(ESCALATE_WAIT_MS)
  const afterEscalation = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: 'echo probe-after-escalation',
    wait_seconds: 5,
  })
  if (!String(afterEscalation?.output ?? '').includes('probe-after-escalation')) {
    fail(`忽略 Ctrl+C 的命令应被强杀，Shell 回到提示符：${JSON.stringify(afterEscalation)}`)
  }
  if (alive(detachedPid)) {
    fail(`启动器拉起的脱钩子进程 ${detachedPid} 应一并被清掉`)
  }

  // 6. 停止端点（终端 AI 面板上那个按钮）能打断正在跑的长命令：
  //    同一条命令里排在后面的语句也不能再执行——「停止」之后不能再跑起来
  const running = fetch(`${base}/api/terminal/sessions/${id}/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      // 后半句故意拆开写：命令回显里没有拼好的串，只有它真的被执行了才会出现
      command: `${stubborn}; Write-Output ('probe-' + 'second-' + 'statement')`,
      wait_seconds: 30,
      max_wait_seconds: 30,
    }),
  }).catch(() => null)
  await sleep(1_500)
  const stopChildPid = await childPidOf(id)
  await call('POST', `/api/terminal/sessions/${id}/chat/stop`)
  await running
  await sleep(ESCALATE_WAIT_MS)
  const afterStop = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: 'echo probe-after-stop',
    wait_seconds: 5,
  })
  if (!String(afterStop?.output ?? '').includes('probe-after-stop')) {
    fail(`点了停止之后 Shell 应回到提示符：${JSON.stringify(afterStop)}`)
  }
  const tailAfterStop = await call('GET', `/api/terminal/sessions/${id}/tail?lines=40`)
  if ((tailAfterStop?.lines ?? []).join('\n').includes('probe-second-statement')) {
    fail('停止之后同一行的后续语句不该再执行')
  }
  if (alive(stopChildPid)) {
    fail(`停止之后夹具拉起的脱钩子进程 ${stopChildPid} 应被清掉`)
  }

  console.log(
    '✓ 停止端点幂等且不关终端 / 超限命令被 Ctrl+C 打断 / 打断后 Shell 仍可用 / 不吃 Ctrl+C 的启动器被强杀且不残留子进程 / 停止端点能打断长命令且后续语句不执行'
  )
} finally {
  try {
    await call('DELETE', `/api/terminal/sessions/${id}`)
  } catch {
    // 影子实例随后整体退出
  }
}
