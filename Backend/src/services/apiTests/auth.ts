/** 鉴权：Basic / Bearer / API Key，以及从登录响应里提取运行时变量。 */

import { MISSING, get as jsonGet } from './jsonpath.js'
import { renderText } from './variables.js'

type Dict = Record<string, unknown>

function headerValue(headers: Record<string, string>, name: string): unknown {
  const lowered = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lowered) return value
  }
  return MISSING
}

export function effectiveAuth(collection: Dict, request: Dict): Dict | null {
  const auth = request.auth as Dict | null | undefined
  if (auth === null || auth === undefined) return (collection.auth as Dict) ?? { type: 'none' }
  if (String(auth.type ?? '') === 'inherit') {
    return (collection.auth as Dict) ?? { type: 'none' }
  }
  return auth
}

export function apply(
  headers: Record<string, string>,
  query: Record<string, string>,
  auth: Dict | null | undefined,
  variables: Record<string, string>
): void {
  const kind = String(auth?.type ?? 'none')
  if (kind === 'none') return

  if (kind === 'basic') {
    const username = renderText(auth?.username ?? '', variables)
    const password = renderText(auth?.password ?? '', variables)
    const token = Buffer.from(`${username}:${password}`, 'utf8').toString('base64')
    headers.Authorization = `Basic ${token}`
    return
  }

  if (kind === 'bearer') {
    const token = renderText(auth?.token ?? '', variables)
    if (token) headers.Authorization = `Bearer ${token}`
    return
  }

  if (kind === 'apiKey') {
    const name = renderText(auth?.name ?? '', variables)
    const value = renderText(auth?.value ?? '', variables)
    if (!name) return
    if (auth?.in === 'query') query[name] = value
    else headers[name] = value
  }
}

function textOf(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return String(value)
}

export function extract(
  rules: Dict,
  body: unknown,
  headers: Record<string, string>,
  cookies: Record<string, string>,
  variables: Record<string, string>
): Record<string, string> {
  for (const [name, rawRule] of Object.entries(rules ?? {})) {
    let value: unknown = MISSING

    if (typeof rawRule === 'string') {
      value = jsonGet(body, rawRule)
    } else if (rawRule !== null && typeof rawRule === 'object') {
      const rule = rawRule as Dict
      const source = String(rule.from ?? 'json')
      if (source === 'header') value = headerValue(headers, String(rule.name ?? ''))
      else if (source === 'cookie') {
        const key = String(rule.name ?? '')
        value = Object.prototype.hasOwnProperty.call(cookies, key) ? cookies[key] : MISSING
      } else if (source === 'json') value = jsonGet(body, String(rule.path ?? ''))
    }

    if (value === MISSING || value === null) continue
    if (typeof value === 'object') variables[name] = JSON.stringify(value)
    else variables[name] = textOf(value)
  }
  return variables
}
