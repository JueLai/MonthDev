/**
 * 回答轮次的运行实例：
 * 轮次生命周期与 HTTP 连接解耦，事件全部缓冲在轮次里，SSE 客户端只是旁听者。
 */

import { randomUUID } from 'node:crypto'

import { HttpError } from '../../lib/errors.js'
import * as chatSessions from './chatSessions.js'
import type { Dict } from './types.js'

/** 一轮回答的运行实例：生命周期与 HTTP 连接解耦，连接断开后仍继续跑完。 */
export interface LiveTurn {
  id: string
  sessionId: string
  /** 本轮回放事件缓冲（连续文本/思考增量已合并），供页面刷新后从头发送回前端重建视图 */
  events: Dict[]
  finished: boolean
  userMessageId: string
  assistantMessageId: string
  controller: AbortController
  waiters: Set<() => void>
  /** 实时订阅回调：直接接收每个原始事件，不受回放缓冲限制影响 */
  listeners: Set<(event: Dict) => void>
}

/** 单轮事件缓冲上限，防止超长轮次把内存撑爆。 */
const TURN_EVENT_LIMIT = 20_000
/** 轮次结束后继续保留的时间，供刷新后的页面回放收尾事件。 */
const TURN_KEEP_MS = 120_000

const _turns = new Map<string, LiveTurn>()
const _sessionTurn = new Map<string, string>()

function sseFrame(event: Dict): string {
  return `data: ${JSON.stringify(event)}\n\n`
}

function wakeTurn(turn: LiveTurn): void {
  for (const wake of turn.waiters) wake()
  turn.waiters.clear()
}

/** 轮次订阅心跳间隔：长工具执行或模型长时间思考时也保持连接活跃，客户端据此判断连接是否还活着。 */
const TURN_WATCH_HEARTBEAT_MS = 5_000

/**
 * 等下一批事件，超时返回 false：供订阅在空闲时补发心跳帧。
 * 超时后把自己从 waiters 里摘掉，避免长时间空闲堆积无用回调。
 */
function waitTurnOrTimeout(turn: LiveTurn, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false
    const finish = (value: boolean): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      turn.waiters.delete(wake)
      resolve(value)
    }
    const wake = (): void => finish(true)
    const timer = setTimeout(() => finish(false), ms)
    timer.unref?.()
    turn.waiters.add(wake)
  })
}

/**
 * 写入回放缓冲：合并连续的文本/思考增量，避免长轮次的事件条数把缓冲撑到上限。
 * 实时订阅者走 listeners 直接拿原始事件，回放缓冲只服务于刷新后的重放。
 */
function bufferTurnEvent(turn: LiveTurn, event: Dict): void {
  if (event.type === 'delta' || event.type === 'think_delta') {
    const last = turn.events[turn.events.length - 1]
    if (last && last.type === event.type) {
      // 替换为新对象而不是原地修改，保证已取走的回放快照不受影响
      turn.events[turn.events.length - 1] = {
        ...last,
        text: `${String(last.text ?? '')}${String(event.text ?? '')}`,
      }
      return
    }
  }
  if (turn.events.length < TURN_EVENT_LIMIT) turn.events.push({ ...event })
}

export function recordTurnEvent(turn: LiveTurn, event: Dict): void {
  if (event.type === 'turn') {
    turn.userMessageId = String(event.user_message_id ?? '')
    turn.assistantMessageId = String(event.assistant_message_id ?? '')
  }
  bufferTurnEvent(turn, event)
  for (const listener of turn.listeners) listener(event)
  wakeTurn(turn)
}

/** 创建并登记一轮回答，返回运行实例供调用方执行。 */
export function createTurn(sessionId: string): LiveTurn {
  const turn: LiveTurn = {
    id: randomUUID().replace(/-/g, '').slice(0, 16),
    sessionId,
    events: [],
    finished: false,
    userMessageId: '',
    assistantMessageId: '',
    controller: new AbortController(),
    waiters: new Set(),
    listeners: new Set(),
  }
  _turns.set(turn.id, turn)
  _sessionTurn.set(sessionId, turn.id)
  return turn
}

/** 轮次收尾：标记结束、唤醒所有订阅者，延迟清理缓冲。 */
export function finishTurn(turn: LiveTurn): void {
  if (_sessionTurn.get(turn.sessionId) === turn.id) _sessionTurn.delete(turn.sessionId)
  turn.finished = true
  wakeTurn(turn)
  // 结束后保留一段时间供刷新后的页面回放，避免刚结束就刷新拿不到收尾事件
  const timer = setTimeout(() => _turns.delete(turn.id), TURN_KEEP_MS)
  timer.unref?.()
}

export interface LiveTurnInfo {
  active: boolean
  turn_id: string
  user_message_id: string
  assistant_message_id: string
}

/** 查询会话当前是否有正在进行的回答，供前端刷新后判断能否续接。 */
export function liveTurn(sessionId: string): LiveTurnInfo {
  const turnId = _sessionTurn.get(sessionId) ?? ''
  const turn = turnId ? _turns.get(turnId) : undefined
  if (!turn || turn.finished) {
    return { active: false, turn_id: '', user_message_id: '', assistant_message_id: '' }
  }
  return {
    active: true,
    turn_id: turn.id,
    user_message_id: turn.userMessageId,
    assistant_message_id: turn.assistantMessageId,
  }
}

/** 轮次是否仍可回放（含结束后的一小段保留期）。 */
export function turnExists(turnId: string): boolean {
  return _turns.has(turnId)
}

/** 当前正在回答的轮次：供自举重启前判断是不是还有别的会话在跑。 */
export function listActiveTurns(): Array<{ sessionId: string; turnId: string }> {
  const active: Array<{ sessionId: string; turnId: string }> = []
  for (const turn of _turns.values()) {
    if (!turn.finished) active.push({ sessionId: turn.sessionId, turnId: turn.id })
  }
  return active
}

/** 停止会话当前正在进行的回答；由后端主动中断，而不是依赖断开连接。 */
export function stopTurn(sessionId: string): void {
  const turnId = _sessionTurn.get(sessionId) ?? ''
  const turn = turnId ? _turns.get(turnId) : undefined
  if (!turn || turn.finished) return
  turn.controller.abort()
}

/** 订阅一轮回答：先回放已缓冲事件，再实时跟随新事件到结束。 */
export async function* subscribeTurn(turnId: string): AsyncGenerator<string> {
  const turn = _turns.get(turnId)
  if (!turn) throw new HttpError(404, '该回答已结束')
  // 同步取回放快照并登记实时监听，两者之间不会插入新事件，保证既不丢也不重复
  const replay = turn.events.slice()
  const queue: Dict[] = []
  const listener = (event: Dict): void => {
    queue.push(event)
  }
  turn.listeners.add(listener)
  try {
    // 先回一帧注释：客户端立刻拿到响应头，之后按心跳判断连接是否还有响应
    yield ': connected\n\n'
    for (const event of replay) yield sseFrame(event)
    while (true) {
      if (queue.length > 0) {
        const pending = queue.splice(0, queue.length)
        for (const event of pending) yield sseFrame(event)
        continue
      }
      if (turn.finished) break
      const hasEvent = await waitTurnOrTimeout(turn, TURN_WATCH_HEARTBEAT_MS)
      if (!hasEvent && queue.length === 0 && !turn.finished) yield ': ping\n\n'
    }
  } finally {
    turn.listeners.delete(listener)
  }
}
