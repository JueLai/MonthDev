/**
 * 自检夹具：像 pg_ctl 那样「拉起一个子进程再原地等」的启动器。
 *
 * 复现真实反馈里的长命令（`pg_ctl -w -t 60 start`）：
 * 1. 自己收到 Ctrl+C 不退出（只打印一行，继续等）；
 * 2. 拉起的子进程是脱钩的（CREATE_NEW_PROCESS_GROUP），Ctrl+C 根本到不了它；
 * 3. 只有把启动器连同它的进程树一起强杀，Shell 才能回到提示符。
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const child = spawn(process.execPath, [path.join(here, 'ignore-sigint.mjs')], {
  detached: true,
  stdio: 'ignore',
  windowsHide: true,
})
child.unref()
console.log(`pg-like: 子进程 pid=${child.pid}`)

process.on('SIGINT', () => {
  console.log('pg-like: 收到 Ctrl+C，但继续等')
})

console.log('pg-like: waiting for server to start.....')
setTimeout(() => {
  console.log('pg-like: server started')
  process.exit(0)
}, 30_000)
