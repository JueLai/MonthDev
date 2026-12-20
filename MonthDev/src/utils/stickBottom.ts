import type { Directive } from 'vue'

/** 距离底部多少像素内仍视作“停在底部” */
const STICK_THRESHOLD = 24

interface StickState {
  /** 是否跟随底部；用户手动上翻后为 false */
  stick: boolean
  observer: MutationObserver
  onScroll: () => void
}

const states = new WeakMap<HTMLElement, StickState>()

/**
 * v-stick-bottom：内容继续增长时自动滚到底部，用户手动上翻后停止跟随。
 * 用于执行过程里思考内容、命令输出与改动差异这些自己带滚动条的区域：
 * 它们默认不会跟随流式输出，长内容会停在开头看不到最新进展。
 */
export const vStickBottom: Directive<HTMLElement> = {
  mounted(el) {
    const state: StickState = {
      stick: true,
      observer: new MutationObserver(() => {
        if (!state.stick) return
        el.scrollTop = el.scrollHeight
      }),
      onScroll: () => {
        state.stick = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD
      },
    }
    el.addEventListener('scroll', state.onScroll, { passive: true })
    state.observer.observe(el, { childList: true, subtree: true, characterData: true })
    states.set(el, state)
    // 展开时内容可能已经超出一屏（如历史消息里的长输出），先落到底部
    el.scrollTop = el.scrollHeight
  },
  unmounted(el) {
    const state = states.get(el)
    if (!state) return
    state.observer.disconnect()
    el.removeEventListener('scroll', state.onScroll)
    states.delete(el)
  },
}
