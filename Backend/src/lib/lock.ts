/**
 * 按 key 串行化的写锁。
 *
 * Python 侧用 threading.Lock 保证同一仓库的 git 写操作不并发；
 * Node 是单线程，但多个请求的 await 会交错，同样需要排队。
 */
const chains = new Map<string, Promise<unknown>>()

export function lockKey(projectId: string, repo: string): string {
  return `${projectId}|${repo || '.'}`
}

export function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = chains.get(key) ?? Promise.resolve()
  // 前一个任务失败也要继续执行下一个，因此 onRejected 同样执行 task
  const run = previous.then(task, task)
  // 链上只保留"已完成"信号，避免错误向上传播导致后续任务被跳过
  chains.set(
    key,
    run.then(
      () => undefined,
      () => undefined
    )
  )
  return run
}
