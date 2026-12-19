import { ref } from 'vue'
import { defineStore } from 'pinia'

export type ToastType = 'success' | 'error' | 'info'

export interface ToastItem {
  id: number
  type: ToastType
  message: string
}

const DURATION: Record<ToastType, number> = {
  success: 2000,
  info: 2000,
  error: 3000,
}

const MAX_VISIBLE = 3

export const useToastStore = defineStore('toast', () => {
  const items = ref<ToastItem[]>([])
  const timers = new Map<number, number>()
  let seq = 0

  function clearTimer(id: number) {
    const timer = timers.get(id)
    if (timer === undefined) return
    window.clearTimeout(timer)
    timers.delete(id)
  }

  function startTimer(id: number, type: ToastType) {
    clearTimer(id)
    timers.set(
      id,
      window.setTimeout(() => dismiss(id), DURATION[type]),
    )
  }

  function dismiss(id: number) {
    clearTimer(id)
    items.value = items.value.filter((item) => item.id !== id)
  }

  /** 悬停时解除自动消失，移开后恢复计时。 */
  function hold(id: number) {
    clearTimer(id)
  }

  function release(id: number) {
    const item = items.value.find((entry) => entry.id === id)
    if (item) startTimer(id, item.type)
  }

  function push(type: ToastType, message: string) {
    const text = message.trim()
    if (!text) return

    const existing = items.value.find((item) => item.type === type && item.message === text)
    if (existing) {
      if (timers.has(existing.id)) startTimer(existing.id, type)
      return
    }

    const id = ++seq
    items.value = [...items.value, { id, type, message: text }]
    while (items.value.length > MAX_VISIBLE) {
      dismiss(items.value[0].id)
    }
    startTimer(id, type)
  }

  const success = (message: string) => push('success', message)
  const error = (message: string) => push('error', message)
  const info = (message: string) => push('info', message)

  return { items, push, dismiss, hold, release, success, error, info }
})
