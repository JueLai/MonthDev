/**
 * 自检探针：#10 控制台历史偶发丢失。
 *
 * 复现路径全部在会话对象上，不需要真实 PTY（用 kind='command' 的只读会话往滚动缓冲灌输出）：
 * 1. 回放截断：重新连接的终端只拿到最后 64KB，跑一次大输出的 git log 之后，
 *    历史就只剩尾部那一段；
 * 2. 回放起点落在转义序列中间：新终端从半个 CSI 开始解析，会把后面的输出吞掉；
 * 3. 输出标记失效：滚动缓冲裁剪后 readAfter(marker) 取到的不是「命令开始之后的新输出」。
 */

import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const distDir = process.env.MD_DIST_DIR
if (!distDir) {
  console.error('缺少 MD_DIST_DIR')
  process.exit(1)
}

process.env.DATA_DIR = path.join(os.tmpdir(), 'monthdev-selfcheck-replay')

const sessionModule = await import(
  pathToFileURL(path.join(distDir, 'services', 'terminal', 'session.js')).href
)
const { TerminalSession, MAX_SCROLLBACK, REPLAY_LIMIT } = sessionModule

const failures = []
function check(condition, message) {
  if (!condition) failures.push(message)
}

const session = new TerminalSession({
  projectId: '',
  cwd: os.tmpdir(),
  title: 'probe-replay',
  kind: 'command',
})

// ---------------------------------------------------------------- 场景 1：大输出后重新连接
// 老历史先写进来，然后用一次「git log」级别的大输出把它挤到后面
const HISTORY_LINES = 200
for (let i = 0; i < HISTORY_LINES; i += 1) {
  session.appendOutput(`\x1b[33mhistory-marker-${String(i).padStart(3, '0')}\x1b[0m\r\n`)
}

const LOG_LINES = 800
for (let i = 0; i < LOG_LINES; i += 1) {
  session.appendOutput(
    `\x1b[33mcommit ${String(i).padStart(4, '0')}abcdef0123456789\x1b[0m\r\n` +
      `Author: Probe <probe@example.com>\r\n` +
      `Date:   Mon Jan 1 00:00:00 2024 +0800\r\n\r\n` +
      `    probe commit message ${i}\r\n\r\n`
  )
}
session.appendOutput('PS E:\\Workspace\\my-23> ')

const replay = session.subscribe(() => {}, () => {})
const replaySize = Buffer.byteLength(replay, 'utf8')
check(
  replaySize <= MAX_SCROLLBACK,
  `回放不应超过滚动缓冲上限（${replaySize} > ${MAX_SCROLLBACK}）`
)
// 回放起点必须不落在转义序列中间：拿到的第一行不该是「半个 CSI」（形如 [33m / [?1049h）
check(
  !/^\[[0-9;?]*[A-Za-z]/.test(replay),
  `回放起点落在了转义序列中间：${JSON.stringify(replay.slice(0, 24))}`
)
// 只要滚动缓冲里还留着老历史，重新连接后的终端就必须能看到它
const retainedText = sessionModule.stripAnsi(session.readAfter(0))
const retainedMarker = retainedText.match(/history-marker-\d{3}/)
check(Boolean(retainedMarker), '前提失败：滚动缓冲里没有可验证的历史标记')
if (retainedMarker) {
  check(
    replay.includes(retainedMarker[0]),
    `重新连接后丢了早于最后 ${REPLAY_LIMIT} 字节的历史（滚动缓冲还留着 ${retainedMarker[0]}，回放里却没有）`
  )
}

// ---------------------------------------------------------------- 场景 2：转义序列不被截断
const ansiSession = new TerminalSession({
  projectId: '',
  cwd: os.tmpdir(),
  title: 'probe-ansi',
  kind: 'command',
})
const ansiLine = '\x1b[38;2;120;200;255mcolored-probe-line\x1b[0m\r\n'
for (let i = 0; i < 6000; i += 1) ansiSession.appendOutput(ansiLine)
const ansiReplay = ansiSession.subscribe(() => {}, () => {})
const stripped = sessionModule.stripAnsi(ansiReplay)
check(
  !/\[[0-9;]*m/.test(stripped),
  `回放里残留了颜色序列残片：${JSON.stringify(stripped.slice(0, 32))}`
)
check(
  stripped.includes('colored-probe-line'),
  '回放里看不到任何输出内容'
)

// ---------------------------------------------------------------- 场景 3：裁剪后输出标记仍然有效
const markerSession = new TerminalSession({
  projectId: '',
  cwd: path.join(os.tmpdir()),
  title: 'probe-marker',
  kind: 'command',
})
for (let i = 0; i < 6000; i += 1) {
  markerSession.appendOutput(`filler line ${String(i).padStart(4, '0')} padding padding\r\n`)
}
const marker = markerSession.scrollbackSize
markerSession.appendOutput('PS> command starts here\r\n')
// 命令执行期间滚动缓冲被裁剪，标记不能因此失效
for (let i = 0; i < 8000; i += 1) {
  markerSession.appendOutput(`command output ${String(i).padStart(4, '0')}\r\n`)
}
markerSession.appendOutput('PS> done\r\n')
const after = markerSession.readAfter(marker)
check(after.includes('command starts here'), '裁剪后 readAfter(marker) 丢了命令回显')
check(after.includes('PS> done'), '裁剪后 readAfter(marker) 丢了命令末尾输出')
check(
  !after.includes('filler line'),
  '裁剪后 readAfter(marker) 把命令开始前的旧内容也当成新输出返回了'
)

if (failures.length) {
  for (const message of failures) console.error(`✗ ${message}`)
  process.exit(1)
}
console.log('✓ 回放保留全部滚动缓冲、起点不切在转义序列中间、裁剪后输出标记依旧有效')
process.exit(0)
