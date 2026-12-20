/**
 * 后端日志落盘：控制台照旧输出，同时追加写入文件，超过大小上限后轮转。
 *
 * 直接同步写文件：日志量不大、实现简单，且不会有「缓冲没落盘」或轮转时的并发写冲突。
 */

import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import path from 'node:path'

export interface LogFileOptions {
  /** 日志目录，不存在时自动创建 */
  dir: string
  /** 文件名，默认 backend.log */
  name?: string
  /** 单个文件的字节上限，超过就轮转，默认 5MB */
  maxBytes?: number
  /** 归档保留份数，默认 3（即 backend.log + backend.1..3.log） */
  maxFiles?: number
  /** 是否同时写到标准输出，默认 true */
  echo?: boolean
}

export interface LogStream {
  write(msg: string): void
}

/**
 * 创建日志写入流（Fastify 的 logger.stream 需要的最小接口）。
 *
 * 写文件失败（磁盘满、目录不可写、被占用等）只降级为「仅控制台输出」，不影响服务本身。
 */
export function createLogStream(options: LogFileOptions): LogStream {
  const name = options.name ?? 'backend.log'
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024
  const maxFiles = options.maxFiles ?? 3
  const echo = options.echo ?? true
  const file = path.join(options.dir, name)

  let fd: number | null = null
  let size = 0

  /** backend.log -> backend.1.log */
  function archive(seq: number): string {
    return path.join(options.dir, name.replace(/\.log$/, `.${seq}.log`))
  }

  function open(): void {
    mkdirSync(options.dir, { recursive: true })
    fd = openSync(file, 'a')
    size = statSync(file).size
  }

  function close(): void {
    if (fd === null) return
    try {
      closeSync(fd)
    } catch {
      // 关闭失败忽略，重新打开时覆盖
    }
    fd = null
  }

  function rotate(): void {
    close()
    try {
      const oldest = archive(maxFiles)
      if (existsSync(oldest)) unlinkSync(oldest)
      for (let seq = maxFiles - 1; seq >= 1; seq -= 1) {
        const from = archive(seq)
        if (existsSync(from)) renameSync(from, archive(seq + 1))
      }
      if (existsSync(file)) renameSync(file, archive(1))
    } catch {
      // 轮转失败（例如文件被其它程序占用）就继续往原文件写
    }
  }

  function write(msg: string): void {
    if (echo) process.stdout.write(msg)
    try {
      if (fd === null) open()
      writeSync(fd as number, msg)
      size += Buffer.byteLength(msg)
      if (size >= maxBytes) {
        rotate()
        open()
      }
    } catch {
      // 写入失败：关掉句柄，下次写再重试，避免异常冒泡到业务代码
      close()
    }
  }

  return { write }
}
