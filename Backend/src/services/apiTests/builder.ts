/** 请求构建：URL 拼接、变量渲染、请求体与 WebSocket 地址转换。 */

import { renderText } from './variables.js'

const SCHEME = /^[a-z][a-z0-9+.\-]*:\/\//i

export function isAbsolute(path: string): boolean {
  return SCHEME.test(path ?? '')
}

export function joinUrl(base: string, path: string): string {
  if (isAbsolute(path)) return path
  if (!base) return path
  if (!path) return base
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

function splitUrl(url: string): { base: string; query: string; fragment: string } {
  let rest = url ?? ''
  let fragment = ''
  const hash = rest.indexOf('#')
  if (hash >= 0) {
    fragment = rest.slice(hash + 1)
    rest = rest.slice(0, hash)
  }
  let query = ''
  const mark = rest.indexOf('?')
  if (mark >= 0) {
    query = rest.slice(mark + 1)
    rest = rest.slice(0, mark)
  }
  return { base: rest, query, fragment }
}

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return value
  }
}

function quotePlus(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, '+')
}

function parsePairs(query: string): Array<[string, string]> {
  if (!query) return []
  return query
    .split('&')
    .filter((item) => item !== '')
    .map((item) => {
      const index = item.indexOf('=')
      if (index < 0) return [decodePart(item), ''] as [string, string]
      return [decodePart(item.slice(0, index)), decodePart(item.slice(index + 1))] as [
        string,
        string,
      ]
    })
}

export function appendQuery(url: string, query: Record<string, string>): string {
  const params = Object.entries(query ?? {}).filter(([key]) => Boolean(key))
  if (params.length === 0) return url

  const { base, query: existing, fragment } = splitUrl(url)
  const pairs = parsePairs(existing)
  pairs.push(...params)

  const encoded = pairs.map(([key, value]) => `${quotePlus(key)}=${quotePlus(value)}`).join('&')
  return `${base}?${encoded}${fragment ? `#${fragment}` : ''}`
}

function renderMap(
  source: Record<string, unknown> | null | undefined,
  variables: Record<string, string>
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(source ?? {})) {
    result[renderText(String(key), variables)] = renderText(
      value === null || value === undefined ? '' : String(value),
      variables
    )
  }
  return result
}

export function buildQuery(
  query: Record<string, unknown> | null | undefined,
  variables: Record<string, string>
): Record<string, string> {
  return renderMap(query, variables)
}

export function buildHeaders(
  headers: Record<string, unknown> | null | undefined,
  variables: Record<string, string>
): Record<string, string> {
  return renderMap(headers, variables)
}

export function buildUrl(
  base: string,
  path: string,
  variables: Record<string, string>,
  query?: Record<string, unknown> | null
): string {
  const target = joinUrl(base, renderText(path ?? '', variables))
  return appendQuery(target, buildQuery(query ?? {}, variables))
}

export function buildBody(
  body: Record<string, unknown> | null | undefined,
  variables: Record<string, string>
): { content: string | null; headers: Record<string, string> } {
  const kind = String(body?.type ?? 'none')
  const content = renderText(body?.content ?? '', variables)
  if (kind === 'none' || !content) return { content: null, headers: {} }
  if (kind === 'json') return { content, headers: { 'Content-Type': 'application/json' } }
  return { content, headers: {} }
}

export function buildWsUrl(
  base: string,
  path: string,
  variables: Record<string, string>,
  query?: Record<string, unknown> | null
): string {
  const url = buildUrl(base, path, variables, query)
  if (/^https:\/\//i.test(url)) return `wss://${url.slice('https://'.length)}`
  if (/^http:\/\//i.test(url)) return `ws://${url.slice('http://'.length)}`
  return url
}
