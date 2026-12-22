/** 自举模式下「重启后端」：查询监督状态、触发重启并轮询健康检查直到就绪。 */

import { ref } from 'vue'
import { fetchSelfStatus, restartSelfBackend } from '../api/self'
import { API_BASE, getErrorMessage } from '../api/client'
import { useToastStore } from '../stores/toast'
import { beginManualRestart, endManualRestart } from './backendRestartGuard'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function useSelfBackendRestart(isSelfProject: () => boolean) {
  const toast = useToastStore()
  const selfSupervised = ref(false)
  const restartingBackend = ref(false)
  const restartConfirmVisible = ref(false)

  async function loadSelfStatus() {
    if (!isSelfProject()) {
      selfSupervised.value = false
      return
    }
    try {
      const status = await fetchSelfStatus()
      selfSupervised.value = status.supervised
    } catch {
      selfSupervised.value = false
    }
  }

  async function restartBackend() {
    restartConfirmVisible.value = false
    if (restartingBackend.value) return
    restartingBackend.value = true
    try {
      await restartSelfBackend()
      // 重启期间全屏上锁，挡住页面操作；成功后整页刷新，遮罩随之消失
      beginManualRestart()
      toast.info('后端正在重启（重新构建约需 10-60 秒），等待就绪…')
      // 重启包含 typecheck + build，给足时间，避免还没构建完就报超时
      const deadline = Date.now() + 120_000
      let ready = false
      let delay = 600
      while (Date.now() < deadline) {
        await sleep(delay)
        delay = Math.min(delay * 2, 3000)
        try {
          const response = await fetch(`${API_BASE}/health`, { cache: 'no-store' })
          if (response.ok) {
            ready = true
            break
          }
        } catch {
          // 后端尚未恢复，继续等待
        }
      }
      if (ready) {
        window.location.reload()
        return
      }
      endManualRestart()
      toast.error('等待后端重启超时，请查看自举后端窗口日志')
    } catch (error) {
      endManualRestart()
      toast.error(getErrorMessage(error))
    } finally {
      restartingBackend.value = false
    }
  }

  return {
    selfSupervised,
    restartingBackend,
    restartConfirmVisible,
    loadSelfStatus,
    restartBackend,
  }
}
