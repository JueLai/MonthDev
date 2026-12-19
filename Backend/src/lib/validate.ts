import type { ZodType } from 'zod'

import { HttpError } from './errors.js'

/** 把 zod 校验失败转成 400，保持与 FastAPI 一致的错误形态。 */
export function parseBody<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data)
  if (!result.success) {
    const issue = result.error.issues[0]
    const path = issue?.path?.join('.') ?? ''
    const message = issue?.message ?? '请求参数无效'
    throw new HttpError(400, path ? `${path}: ${message}` : message)
  }
  return result.data
}
