/** 与 FastAPI 的 HTTPException 对齐：错误响应体统一为 { detail: string }。 */
export class HttpError extends Error {
  readonly statusCode: number

  constructor(statusCode: number, message: string) {
    super(message)
    this.name = 'HttpError'
    this.statusCode = statusCode
  }
}

export function badRequest(message: string): never {
  throw new HttpError(400, message)
}

export function notFound(message: string): never {
  throw new HttpError(404, message)
}

export function conflict(message: string): never {
  throw new HttpError(409, message)
}
