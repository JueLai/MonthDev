/** 断言：HTTP 响应断言与会话消息断言。 */

import { MISSING, get as jsonGet } from './jsonpath.js'
import { renderText } from './variables.js'

type Dict = Record<string, unknown>

export interface AssertionItem {
  type: string
  label: string
  ok: boolean
  expected: string
  actual: string
}

export function text(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (value === MISSING) return 'missing'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function expectedOf(raw: unknown, variables: Record<string, string>): string {
  if (typeof raw === 'string') return renderText(raw, variables)
  return text(raw)
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const raw = String(value ?? '').trim()
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : null
}

function equals(actual: unknown, expected: string): boolean {
  if (typeof actual === 'boolean') return text(actual) === expected.trim().toLowerCase()
  if (typeof actual === 'number') {
    const left = toNumber(actual)
    const right = toNumber(expected)
    return left !== null && right !== null && left === right
  }
  return text(actual) === expected
}

function compare(actual: unknown, op: string, expected: string): boolean {
  if (op === 'exists') return actual !== MISSING && actual !== null
  if (op === 'eq') return actual !== MISSING && equals(actual, expected)
  if (op === 'ne') return actual === MISSING || !equals(actual, expected)
  if (op === 'contains') return text(actual).includes(expected)
  if (op === 'gt' || op === 'lt') {
    const left = toNumber(actual)
    const right = toNumber(expected)
    if (left === null || right === null) return false
    return op === 'gt' ? left > right : left < right
  }
  return false
}

function headerValue(headers: Record<string, string>, name: string): unknown {
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === target) return value
  }
  return MISSING
}

function item(
  label: string,
  ok: boolean,
  expected: string,
  actual: unknown,
  type: string
): AssertionItem {
  return {
    type,
    label,
    ok,
    expected,
    actual: actual === MISSING ? '未找到' : text(actual),
  }
}

function labelFor(path: string, op: string, expected: string): string {
  return op === 'exists' ? `${path} 存在` : `${path} ${op} ${expected}`
}

export function evaluateHttp(
  assertions: unknown,
  options: {
    status: number
    headers: Record<string, string>
    bodyText: string
    json?: unknown
    elapsedMs: number
    variables: Record<string, string>
  }
): { ok: boolean; items: AssertionItem[] } {
  const items: AssertionItem[] = []
  const list = Array.isArray(assertions) ? assertions : []

  for (const raw of list) {
    if (raw === null || typeof raw !== 'object') continue
    const rule = raw as Dict
    const kind = rule.type
    const op = String(rule.op ?? 'eq')
    const expected = expectedOf(rule.value, options.variables)

    if (kind === 'status') {
      items.push(
        item(
          `状态码 ${op} ${expected}`,
          compare(options.status, op, expected),
          expected,
          options.status,
          'status'
        )
      )
    } else if (kind === 'json') {
      const path = String(rule.path ?? '$')
      const actual = jsonGet(options.json, path)
      items.push(item(labelFor(path, op, expected), compare(actual, op, expected), expected, actual, 'json'))
    } else if (kind === 'body') {
      items.push(
        item(
          `响应体 ${op} ${expected}`,
          compare(options.bodyText, op, expected),
          expected,
          options.bodyText.slice(0, 200),
          'body'
        )
      )
    } else if (kind === 'header') {
      const name = String(rule.name ?? '')
      const actual = headerValue(options.headers, name)
      items.push(
        item(`响应头 ${name} ${op} ${expected}`, compare(actual, op, expected), expected, actual, 'header')
      )
    } else if (kind === 'time') {
      const timeOp = op || 'lt'
      items.push(
        item(
          `耗时 ${timeOp} ${expected} ms`,
          compare(options.elapsedMs, timeOp, expected),
          expected,
          `${options.elapsedMs} ms`,
          'time'
        )
      )
    }
  }

  return { ok: items.every((entry) => entry.ok), items }
}

export function evaluateExpect(
  expect: Dict,
  options: { text: string; eventName: string; variables: Record<string, string> }
): AssertionItem {
  let jsonData: unknown = null
  try {
    jsonData = options.text ? JSON.parse(options.text) : null
  } catch {
    jsonData = null
  }

  const expectedEvent = String(expect.event ?? '')
  if (expectedEvent && expectedEvent !== options.eventName) {
    return item(
      `事件名 = ${expectedEvent}`,
      false,
      expectedEvent,
      options.eventName || '未找到',
      'event'
    )
  }

  const path = String(expect.json ?? '')
  if (path) {
    const op = String(expect.op ?? 'eq')
    const expected = expectedOf(expect.value, options.variables)
    const actual = jsonGet(jsonData, path)
    return item(labelFor(path, op, expected), compare(actual, op, expected), expected, actual, 'json')
  }

  const contains = expect.data_contains
  if (contains !== undefined && contains !== null && String(contains) !== '') {
    const expected = expectedOf(contains, options.variables)
    return item(
      `消息包含 ${expected}`,
      options.text.includes(expected),
      expected,
      options.text.slice(0, 200),
      'body'
    )
  }

  if (expectedEvent) {
    return item(`事件名 = ${expectedEvent}`, true, expectedEvent, options.eventName, 'event')
  }

  return item('收到任意消息', true, '任意消息', options.text.slice(0, 200), 'any')
}
