/** 极简异步队列：对应 Python 的 asyncio.Queue。 */

export const TIMEOUT = Symbol('timeout')

export class AsyncQueue<T> {
  private items: T[] = []
  private waiters: Array<(value: T) => void> = []

  constructor(private readonly maxSize = 0) {}

  get size(): number {
    return this.items.length
  }

  /** 有上限时返回 false 表示入队失败（对应 put_nowait + QueueFull）。 */
  push(item: T): boolean {
    const waiter = this.waiters.shift()
    if (waiter) {
      waiter(item)
      return true
    }
    if (this.maxSize > 0 && this.items.length >= this.maxSize) return false
    this.items.push(item)
    return true
  }

  take(): Promise<T> {
    const item = this.items.shift()
    if (item !== undefined) return Promise.resolve(item)
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  takeWithTimeout(ms: number): Promise<T | typeof TIMEOUT> {
    const item = this.items.shift()
    if (item !== undefined) return Promise.resolve(item)

    return new Promise((resolve) => {
      const waiter = (value: T): void => {
        clearTimeout(timer)
        resolve(value)
      }
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((entry) => entry !== waiter)
        resolve(TIMEOUT)
      }, ms)
      this.waiters.push(waiter)
    })
  }

  clear(): void {
    this.items = []
    this.waiters = []
  }
}
