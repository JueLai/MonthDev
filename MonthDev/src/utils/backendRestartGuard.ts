/**
 * 后端重启时的全局锁屏，两种触发方式：
 *
 * 1. Agent 推动重启：后端会在一段时间后离线重建。前端轮询 /api/self/status
 *    发现 restart_pending 就立刻显示遮罩，直到后端重新就绪。
 * 2. 用户手动点“重启后端”：由 beginManualRestart / endManualRestart 直接接管。
 *    手动重启自己轮询健康检查并整页刷新，看守在这期间完全让位。
 *
 * 轮询只在自举监督模式下进行：非自举环境重启只能靠手动，不需要锁屏。
 * 这是全局单例：组件在根节点挂载时启动一次即可。
 */

import { ref } from 'vue'
import { fetchSelfStatus, restartSelfBackend } from '../api/self'

/** 空闲时的检查间隔：自举模式要尽快发现重启；非自举只偶尔确认一次是否切到了自举 */
const POLL_SUPERVISED_MS = 2_000
const POLL_UNSUPERVISED_MS = 15_000
/** 已发现重启挂起后的探测间隔：重启期间要快速捕捉“重新就绪”的那一刻 */
const POLL_PENDING_MS = 800
/** 没抓到“后端下线”时，连续健康多少次算重启已完成（兜底极快的重启） */
const HEALTHY_STREAK_DONE = 3

const visible = ref(false)
/** 重启走到哪一步：排队等 Agent 结束 / 已开始重建；遮罩文案据此区分，不能把「排队中」说成「重启中」 */
const stage = ref<'idle' | 'waiting' | 'restarting'>('idle')
/** 排队阶段在阻挡重启的 Agent 名称，给用户一个「在等谁」的交代 */
const blocking = ref<string[]>([])

let started = false
let timer: number | undefined
/** 正在 sleep 的恢复函数：停止看守时立即唤醒等待中的循环 */
let wake: (() => void) | null = null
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
  blocking.value = []
  blockKeyboard(false)
  document.body.classList.remove('is-backend-restarting')
}

/** 一次状态查询：返回重启是否挂起（含阶段与阻挡者），后端不可达时返回 null。 */
async function checkStatus(): Promise<{
  pending: boolean
  supervised: boolean
  stage: 'waiting' | 'restarting'
  blocking: string[]
} | null> {
  try {
    const status = await fetchSelfStatus()
    const pending = Boolean(status.restart_pending)
    return {
      pending,
      supervised: Boolean(status.supervised),
      stage: status.restart_stage === 'waiting' ? 'waiting' : 'restarting',
      blocking: status.blocking ?? [],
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

  if (!visible.value) {
    if (status?.pending) showOverlay()
    stage.value = status?.pending ? status.stage : 'idle'
    blocking.value = status?.pending ? status.blocking : []
    const supervised = status?.supervised ?? true
    await sleep(visible.value ? POLL_PENDING_MS : supervised ? POLL_SUPERVISED_MS : POLL_UNSUPERVISED_MS)
    return
  }

  // 遮罩已显示：等“后端掉线 → 重新就绪且不再挂起重启”
  if (!status) {
    downSeen = true
    healthyStreak = 0
    // 后端已掉线：这时才是真的在重建
    stage.value = 'restarting'
    blocking.value = []
    await sleep(POLL_PENDING_MS)
    return
  }
  if (status.pending) {
    stage.value = status.stage
    blocking.value = status.blocking
    healthyStreak = 0
    await sleep(POLL_PENDING_MS)
    return
  }

  healthyStreak += 1
  if (!downSeen && healthyStreak < HEALTHY_STREAK_DONE) {
    await sleep(POLL_PENDING_MS)
    return
  }

  // 重启完成：解锁并整页刷新，拿到新构建的前端与新后端状态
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
  blocking.value = []
  showOverlay()
}

/** 手动重启结束（失败或超时）：解锁，并把看守的状态机复位后交回去继续轮询。 */
export function endManualRestart(): void {
  if (!manualHold) return
  manualHold = false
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
  return { visible, stage, blocking, start: startBackendRestartGuard, stop: stopBackendRestartGuard }
}

/** 排队阶段直接催一下：请求后端立即排定重启，不再等任何 Agent */
export async function forceRestartNow(): Promise<void> {
  await restartSelfBackend()
  stage.value = 'restarting'
  blocking.value = []
}
