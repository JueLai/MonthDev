/**
 * 后端重启时的全局锁屏，两种触发方式：
 *
 * 1. Agent 推动重启：`restart_backend` 只是一个信号——后端要等这一轮回答写完（消息全部输出完）
 *    才真正重建。所以「已收到信号、还在等回答结束」（restart_stage = queued / waiting）
 *    完全不上锁，遮罩只在真的开始重建（restarting）或后端已掉线时才出现，
 *    不会把还在流式输出的总结盖住。
 * 2. 用户手动点“重启后端”：由 beginManualRestart / endManualRestart 直接接管。
 *    手动重启自己轮询健康检查并整页刷新，看守在这期间完全让位。
 *
 * 轮询只在自举监督模式下进行：非自举环境重启只能靠手动，不需要锁屏。
 * 这是全局单例：组件在根节点挂载时启动一次即可。
 */

import { ref } from 'vue'
import { fetchSelfStatus } from '../api/self'

/** 空闲时的检查间隔：自举模式要尽快发现重启；非自举只偶尔确认一次是否切到了自举 */
const POLL_SUPERVISED_MS = 2_000
const POLL_UNSUPERVISED_MS = 15_000
/** 已发现重启挂起后的探测间隔：重启期间要快速捕捉“重新就绪”的那一刻 */
const POLL_PENDING_MS = 800
/** 没抓到“后端下线”时，连续健康多少次算重启已完成（兜底极快的重启） */
const HEALTHY_STREAK_DONE = 3

const visible = ref(false)
/** 遮罩文案状态：idle 未遮罩 / restarting 后端已开始重建 */
const stage = ref<'idle' | 'restarting'>('idle')

let started = false
let timer: number | undefined
/** 正在 sleep 的恢复函数：停止看守时立即唤醒等待中的循环 */
let wake: (() => void) | null = null
/** 已经看到过后端发出的重启信号（含还在等本轮回答写完的 queued 阶段） */
let restartSeen = false
let downSeen = false
let healthyStreak = 0
/** 手动重启接管期间，看守暂停自己的状态机（包括刷新页面），由调用方完全接管 */
let manualHold = false
/** 遮罩期间把键盘输入也拦掉 */
let keyBlocker: ((event: KeyboardEvent) => void) | null = null

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    wake = resolve
    timer = window.setTimeout(() => {
      timer = undefined
      wake = null
      resolve()
    }, ms)
  })
}

function blockKeyboard(block: boolean): void {
  if (block && !keyBlocker) {
    keyBlocker = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', keyBlocker, true)
    window.addEventListener('keyup', keyBlocker, true)
    return
  }
  if (!block && keyBlocker) {
    window.removeEventListener('keydown', keyBlocker, true)
    window.removeEventListener('keyup', keyBlocker, true)
    keyBlocker = null
  }
}

function showOverlay(): void {
  if (visible.value) return
  downSeen = false
  healthyStreak = 0
  visible.value = true
  blockKeyboard(true)
  // 遮罩期间顺便收掉可能残留的右键菜单等浮层
  document.body.classList.add('is-backend-restarting')
}

function hideOverlay(): void {
  if (!visible.value) return
  visible.value = false
  stage.value = 'idle'
  blockKeyboard(false)
  document.body.classList.remove('is-backend-restarting')
}

/** 一次状态查询：返回重启是否挂起（含阶段），后端不可达时返回 null。 */
async function checkStatus(): Promise<{
  pending: boolean
  supervised: boolean
  stage: 'idle' | 'queued' | 'waiting' | 'restarting'
} | null> {
  try {
    const status = await fetchSelfStatus()
    const pending = Boolean(status.restart_pending)
    return {
      pending,
      supervised: Boolean(status.supervised),
      stage: status.restart_stage ?? (pending ? 'restarting' : 'idle'),
    }
  } catch {
    return null
  }
}

async function step(): Promise<void> {
  if (manualHold) {
    await sleep(POLL_PENDING_MS)
    return
  }

  const status = await checkStatus()

  // 后端不可达：只有之前确认过重启信号，才知道这是「正在重建」而不是后端挂了
  if (!status) {
    if (restartSeen) {
      downSeen = true
      healthyStreak = 0
      showOverlay()
      stage.value = 'restarting'
      await sleep(POLL_PENDING_MS)
      return
    }
    await sleep(POLL_SUPERVISED_MS)
    return
  }

  if (status.pending) {
    restartSeen = true
    healthyStreak = 0
    // queued / waiting：还在等本轮回答写完或其它 Agent 的宽限，回答照样在流式输出，不能上锁
    if (status.stage === 'restarting') {
      showOverlay()
      stage.value = 'restarting'
    }
    await sleep(POLL_PENDING_MS)
    return
  }

  if (!restartSeen) {
    // 没有重启信号：普通状态下不上锁，只按监督模式决定下一次检查间隔
    if (visible.value) hideOverlay()
    await sleep(status.supervised ? POLL_SUPERVISED_MS : POLL_UNSUPERVISED_MS)
    return
  }

  // 看到过重启信号，现在后端健康且不再挂起：重启已完成
  healthyStreak += 1
  if (!downSeen && healthyStreak < HEALTHY_STREAK_DONE) {
    await sleep(POLL_PENDING_MS)
    return
  }

  // 重启完成：解锁并整页刷新，拿到新构建的前端与新后端状态
  restartSeen = false
  downSeen = false
  healthyStreak = 0
  hideOverlay()
  window.location.reload()
}

async function loop(): Promise<void> {
  while (started) {
    try {
      await step()
    } catch {
      await sleep(POLL_SUPERVISED_MS)
    }
  }
}

/**
 * 手动重启开始：立即上锁，并让看守暂停自己的状态机。
 * 手动重启成功后调用方会整页刷新，遮罩随之消失；失败 / 超时时调用 endManualRestart 解锁。
 */
export function beginManualRestart(): void {
  manualHold = true
  stage.value = 'restarting'
  showOverlay()
}

/** 手动重启结束（失败或超时）：解锁，并把看守的状态机复位后交回去继续轮询。 */
export function endManualRestart(): void {
  if (!manualHold) return
  manualHold = false
  restartSeen = false
  downSeen = false
  healthyStreak = 0
  hideOverlay()
}
/** 启动全局重启看守（幂等，在根组件挂载时调用一次）。 */
export function startBackendRestartGuard(): void {
  if (started) return
  started = true
  void loop()
}

/** 停止看守（仅用于根组件卸载，正常使用不会调用）。 */
export function stopBackendRestartGuard(): void {
  started = false
  if (timer !== undefined) {
    window.clearTimeout(timer)
    timer = undefined
  }
  wake?.()
  wake = null
  hideOverlay()
}

export function useBackendRestartGuard() {
  return { visible, stage, start: startBackendRestartGuard, stop: stopBackendRestartGuard }
}
