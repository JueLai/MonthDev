import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  closeTerminalSession,
  createTerminalSession,
  listTerminalSessions,
  type CreateTerminalInput,
  type TerminalSession,
} from '../api/terminal'

export const useTerminalStore = defineStore('terminal', () => {
  const projectId = ref('')
  const sessions = ref<TerminalSession[]>([])
  const activeId = ref('')
  const loading = ref(false)
  const creating = ref(false)
  const loadedProject = ref('')

  /** 同名会话追加序号，避免标签看起来一模一样。 */
  function label(session: TerminalSession) {
    const same = sessions.value.filter((item) => item.title === session.title)
    if (same.length < 2) return session.title
    return `${session.title} ${same.findIndex((item) => item.id === session.id) + 1}`
  }

  function reset() {
    sessions.value = []
    activeId.value = ''
    loadedProject.value = ''
  }

  /** projectId 为空串表示独立终端（用户主目录） */
  async function load(id: string) {
    if (projectId.value !== id) {
      projectId.value = id
      reset()
    }
    loading.value = true
    try {
      const items = await listTerminalSessions(id)
      if (projectId.value !== id) return
      sessions.value = items
      loadedProject.value = id
      if (!items.some((item) => item.id === activeId.value)) {
        activeId.value = items[0]?.id ?? ''
      }
    } finally {
      loading.value = false
    }
  }

  async function ensureLoaded(id: string, force = false) {
    if (!force && loadedProject.value === id && sessions.value.length) return
    await load(id)
  }

  async function create(id: string, input: CreateTerminalInput = {}) {
    if (creating.value) return
    creating.value = true
    try {
      const session = await createTerminalSession(id, input)
      sessions.value = [...sessions.value, session]
      activeId.value = session.id
      loadedProject.value = id
    } finally {
      creating.value = false
    }
  }

  async function close(id: string, sessionId: string) {
    const index = sessions.value.findIndex((item) => item.id === sessionId)
    if (index < 0) return

    let failure: unknown = null
    try {
      await closeTerminalSession(id, sessionId)
    } catch (error) {
      // 会话可能已退出或被后端回收，本地照常关闭，但把错误抛给调用方提示
      failure = error
    }

    const next = sessions.value.filter((item) => item.id !== sessionId)
    sessions.value = next
    if (activeId.value === sessionId) {
      activeId.value = next[Math.min(index, next.length - 1)]?.id ?? ''
    }
    if (failure) throw failure
  }

  /** 重启：按原连接信息新建会话并就地替换标签。 */
  async function restart(id: string, sessionId: string) {
    const index = sessions.value.findIndex((item) => item.id === sessionId)
    if (index < 0) return
    const target = sessions.value[index]

    const created = await createTerminalSession(id, {
      kind: target.kind,
      cwd: target.kind === 'local' ? target.cwd : undefined,
      ssh: target.ssh
        ? {
            name: target.ssh.name,
            host: target.ssh.host,
            port: target.ssh.port,
            username: target.ssh.username,
            auth_type: target.ssh.auth_type,
            key_path: target.ssh.key_path,
            host_id: target.ssh.host_id,
            remote_dir: target.ssh.remote_dir,
          }
        : undefined,
    })
    const next = [...sessions.value]
    next.splice(index, 1, created)
    sessions.value = next
    activeId.value = created.id

    try {
      await closeTerminalSession(id, sessionId)
    } catch {
      // 原会话已不存在时忽略
    }
  }

  function setActive(sessionId: string) {
    if (sessions.value.some((item) => item.id === sessionId)) activeId.value = sessionId
  }

  function markExited(sessionId: string, exitCode: number | null) {
    sessions.value = sessions.value.map((item) =>
      item.id === sessionId ? { ...item, state: 'exited', exit_code: exitCode } : item,
    )
  }

  return {
    projectId,
    sessions,
    activeId,
    loading,
    creating,
    label,
    load,
    ensureLoaded,
    reset,
    create,
    close,
    restart,
    setActive,
    markExited,
  }
})
