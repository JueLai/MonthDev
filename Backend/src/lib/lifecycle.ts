/** 进程退出钩子：供自举重启等场景主动触发优雅关闭。 */

type ShutdownHandler = (reason: string) => Promise<void> | void

let handler: ShutdownHandler | null = null

export function registerShutdownHandler(fn: ShutdownHandler): void {
  handler = fn
}

export function requestShutdown(reason: string): void {
  if (handler) {
    void handler(reason)
    return
  }
  process.exit(0)
}
