/**
 * 自检探针：#11 一轮回答结束后自动关闭本轮新建的 Agent 终端。
 *
 * 影子实例里没有真实模型，跑不起一轮完整对话，所以直接跑隔离构建产物里的终端服务：
 * 用同一个对话会话 id 造出几个 Agent 终端，模拟「轮次开始拍快照 → 轮次结束回收」的流程，
 * 断言只关掉本轮新建、且未被用户接管的那些。
 */

import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const distDir = process.env.MD_DIST_DIR
if (!distDir) {
  console.error('缺少 MD_DIST_DIR')
  process.exit(1)
}

// 探针只测内存里的终端登记表，但终端服务会连带加载配置与数据库，
// 先把数据目录指到临时目录，避免碰到真实数据。
process.env.DATA_DIR = path.join(os.tmpdir(), 'monthdev-selfcheck-reap')

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

function expect(condition, message) {
  if (!condition) fail(message)
}

const terminal = await import(
  pathToFileURL(path.join(distDir, 'services', 'terminal', 'index.js')).href
)

expect(typeof terminal.closeTurnAgentSessions === 'function', '构建产物里没有 closeTurnAgentSessions')
expect(typeof terminal.agentSessionIds === 'function', '构建产物里没有 agentSessionIds')
expect(typeof terminal.closeAgentSessionsOf === 'function', '构建产物里没有 closeAgentSessionsOf')

const chatId = 'probe-chat-session'
const created = []

async function spawnAgent(title) {
  const session = await terminal.createSession({
    projectId: '',
    rows: 24,
    cols: 80,
    owner: 'agent',
    agentSessionId: chatId,
    title,
  })
  created.push(session.id)
  return session
}

try {
  // 上一轮就留下的常驻 Agent 终端（快照里已存在）
  const before = await spawnAgent('probe-before')
  // 上一轮遗留的只读命令条目（同样在快照里）
  const stale = terminal.createCommandSession({
    projectId: '',
    cwd: os.tmpdir(),
    command: 'git status',
    runId: chatId,
  })
  const baseline = terminal.agentSessionIds('', chatId)
  expect(baseline.has(before.id), '快照应包含轮次开始前就存在的 Agent 终端')

  // 本轮新建的两个：一个没人接管，一个用户已经手动输入过
  const fresh = await spawnAgent('probe-fresh')
  const adopted = await spawnAgent('probe-adopted')
  adopted.writeUser('echo probe\r')

  // 本轮 run_command 的只读命令条目：输出在对话历史里，标签不该留下
  const command = terminal.createCommandSession({
    projectId: '',
    cwd: os.tmpdir(),
    command: 'git log -1',
    runId: chatId,
  })

  const closed = terminal.closeTurnAgentSessions('', chatId, baseline)
  expect(closed.includes(fresh.id), `本轮新建的 Agent 终端应关闭：${JSON.stringify(closed)}`)
  expect(
    closed.includes(command.id),
    `本轮新建的只读命令条目应随回合结束关闭：${JSON.stringify(closed)}`
  )
  expect(
    closed.includes(stale.id),
    `上一轮遗留的只读命令条目也应被清掉：${JSON.stringify(closed)}`
  )
  expect(
    !closed.includes(before.id) && !closed.includes(adopted.id),
    `遗留常驻终端与用户已接管的终端不该被关闭：${JSON.stringify(closed)}`
  )

  const alive = new Set(terminal.listSessions('').map((item) => String(item.id)))
  expect(!alive.has(fresh.id), '本轮新建的 Agent 终端应已从会话列表移除')
  expect(!alive.has(command.id), '只读命令条目应已从会话列表移除')
  expect(!alive.has(stale.id), '遗留的只读命令条目应已从会话列表移除')
  expect(alive.has(before.id), '轮次开始前就存在的终端不该被关闭')
  expect(alive.has(adopted.id), '用户已接管的终端不该被关闭')

  // 会话被删除时，它名下的 Agent 终端全部关闭（不再区分是否被接管）
  const leftoverCommand = terminal.createCommandSession({
    projectId: '',
    cwd: os.tmpdir(),
    command: 'git branch',
    runId: chatId,
  })
  const cleared = terminal.closeAgentSessionsOf(chatId)
  expect(cleared.includes(before.id), `删除会话时应关闭遗留终端：${JSON.stringify(cleared)}`)
  expect(cleared.includes(adopted.id), `删除会话时应关闭已接管终端：${JSON.stringify(cleared)}`)
  expect(
    cleared.includes(leftoverCommand.id),
    `只读命令条目也应由会话删除关闭：${JSON.stringify(cleared)}`
  )

  console.log('✓ 轮次结束回收本轮新建终端与全部只读命令条目，遗留/已接管终端保留')
} finally {
  for (const id of created) {
    try {
      terminal.closeSession('', id)
    } catch {
      // 已关闭或已被回收
    }
  }
}

// 探针起的子进程会拖住事件循环，断言跑完直接退出
process.exit(0)
