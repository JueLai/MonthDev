/**
 * 自检探针：方案 4（命令退出策略与「停止」）。
 *
 * 断言五件事：
 * 1. `POST /terminal/sessions/:id/chat/stop` 幂等返回 204，且**不关闭终端**（终端仍在列表里 running）；
 * 2. 常驻命令用 `background: true`（dev server / 数据库 / `pg_ctl -w start`）：写进终端就返回，
 *    不等到它退出（background + still_running 为 true，进程确实在跑）；
 * 3. 单条命令超过 max_wait_seconds 时**不再打断**：只交还控制权（still_running: true，
 *    耗时远小于命令本身），命令留在终端里继续跑，之后点停止才收场；
 * 4. 停止端点能真正打断长命令：像 `pg_ctl -w start` 那样「启动器 + 脱钩子进程」的命令，
 *    启动器（不吃 Ctrl+C）与脱钩子进程都得消失，同一条命令里排在后面的语句也不能再跑；
 * 5. 普通命令不误标 still_running / background，停止之后 Shell 仍可用（终端不关）。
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

/** 终端尾部文本。 */
async function tailText(id, lines = 40) {
  const tail = await call('GET', `/api/terminal/sessions/${id}/tail?lines=${lines}`)
  return (tail?.lines ?? []).join('\n')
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

  // 2. 普通命令：不误标 still_running / background
  const plain = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: 'echo probe-plain',
    wait_seconds: 5,
  })
  if (!String(plain?.output ?? '').includes('probe-plain')) {
    fail(`普通命令输出不对：${JSON.stringify(plain)}`)
  }
  if (plain?.still_running) fail(`普通命令不该被标记 still_running：${JSON.stringify(plain)}`)
  if (plain?.background) fail(`普通命令不该被标记 background：${JSON.stringify(plain)}`)

  // 3. 常驻命令 background：写进去就交还，绝不等它退出
  //    同一条命令里再挂一句后续语句——停止之后它不能被跑起来
  const bgStarted = Date.now()
  const bg = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: `${stubborn}; Write-Output ('probe-' + 'second-' + 'statement')`,
    wait_seconds: 5,
    background: true,
  })
  const bgElapsed = Date.now() - bgStarted
  if (bg?.background !== true) fail(`background 命令应返回 background: true：${JSON.stringify(bg)}`)
  if (bg?.still_running !== true) fail(`常驻命令应返回 still_running: true：${JSON.stringify(bg)}`)
  if (bgElapsed > 15_000) fail(`background 命令不该等它跑完（耗时 ${bgElapsed}ms）`)
  const bgPid = await childPidOf(id)
  if (!bgPid) fail('夹具应打印脱钩子进程的 pid')
  if (!alive(bgPid)) fail(`background 命令应继续在终端里跑，子进程 ${bgPid} 却没了`)

  // 4. 停止端点（终端 AI 面板那个按钮）能真正打断它：启动器与脱钩子进程都清掉，后续语句不执行
  await call('POST', `/api/terminal/sessions/${id}/chat/stop`)
  await sleep(ESCALATE_WAIT_MS)
  if (alive(bgPid)) fail(`停止之后夹具拉起的脱钩子进程 ${bgPid} 应被清掉`)
  if ((await tailText(id)).includes('probe-second-statement')) {
    fail('停止之后同一行的后续语句不该再执行')
  }
  const afterStop = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: 'echo probe-after-stop',
    wait_seconds: 5,
  })
  if (!String(afterStop?.output ?? '').includes('probe-after-stop')) {
    fail(`点了停止之后 Shell 应回到提示符、终端仍可用：${JSON.stringify(afterStop)}`)
  }

  // 5. 超过 max_wait_seconds 只是不再等，不再写 Ctrl+C（否则会把常驻服务打死）
  const timeoutStarted = Date.now()
  const timed = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: silent,
    wait_seconds: 30,
    max_wait_seconds: 2,
  })
  const timedElapsed = Date.now() - timeoutStarted
  if (timed?.still_running !== true) fail(`超时未结束的命令应标记 still_running：${JSON.stringify(timed)}`)
  if (timedElapsed > 15_000) fail(`超时太慢（${timedElapsed}ms），说明还在死等 wait_seconds`)
  if ((await tailText(id, 20)).trimEnd().match(/PS [A-Za-z]:\\[^>]*>\s*$/)) {
    fail('超时不应该打断命令，Shell 这会儿不应该已经回到提示符')
  }
  // 用户点停止才真的打断，之后终端照常可用
  await call('POST', `/api/terminal/sessions/${id}/chat/stop`)
  await sleep(ESCALATE_WAIT_MS)
  const afterTimeout = await call('POST', `/api/terminal/sessions/${id}/run`, {
    command: 'echo probe-after-timeout',
    wait_seconds: 5,
  })
  if (!String(afterTimeout?.output ?? '').includes('probe-after-timeout')) {
    fail(`超时后点停止应能收场：${JSON.stringify(afterTimeout)}`)
  }

  console.log(
    '✓ 停止端点幂等且不关终端 / 常驻命令 background 立即交还且继续在跑 / 停止能清掉启动器与脱钩子进程且后续语句不执行 / 超时只交还控制权不打断'
  )
} finally {
  try {
    await call('DELETE', `/api/terminal/sessions/${id}`)
  } catch {
    // 影子实例随后整体退出
  }
}
