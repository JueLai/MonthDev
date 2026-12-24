import { acceptHMRUpdate, defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  closeTerminalSession,
  createTerminalSession,
  listTerminalSessions,
  type CreateTerminalInput,
  type TerminalSession,
} from '../api/terminal'

export type TerminalSplitDirection = 'row' | 'column'

export interface TerminalGroup {
  id: string
  sessionIds: string[]
  direction: TerminalSplitDirection
}

export const useTerminalStore = defineStore('terminal', () => {
  /** 会话列表轮询间隔：Agent 新建/回收终端后标签栏自动同步 */
  const SYNC_INTERVAL = 2000
  /** 刚创建的本地会话在轮询结果里的宽限期，避免创建与轮询竞态导致标签闪没 */
  const SYNC_GRACE = 3000

  const projectId = ref('')
  const sessions = ref<TerminalSession[]>([])
  const activeId = ref('')
  const loading = ref(false)
  const creating = ref(false)
  const loadedProject = ref('')
  /** 终端分组：同组内的会话以拆分方式并排显示，单会话自成一组 */
  const groups = ref<TerminalGroup[]>([])
  let groupSeq = 0

  const activeGroup = computed(
    () => groups.value.find((group) => group.sessionIds.includes(activeId.value)) ?? groups.value[0] ?? null,
  )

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
    groups.value = []
  }

  /** 让分组与会话列表保持一致：移除已失效会话，未归组的会话补成独立分组。 */
  function syncGroups() {
    const valid = new Set(sessions.value.map((item) => item.id))
    const assigned = new Set<string>()
    const next: TerminalGroup[] = []

    for (const group of groups.value) {
      const sessionIds = group.sessionIds.filter((id) => {
        if (!valid.has(id) || assigned.has(id)) return false
        assigned.add(id)
        return true
      })
      if (sessionIds.length) next.push({ ...group, sessionIds })
    }

    for (const session of sessions.value) {
      if (assigned.has(session.id)) continue
      assigned.add(session.id)
      groupSeq += 1
      next.push({ id: `group-${groupSeq}`, sessionIds: [session.id], direction: 'row' })
    }

    groups.value = next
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
      syncGroups()
    } finally {
      loading.value = false
    }
  }

  async function ensureLoaded(id: string, force = false) {
    if (!force && loadedProject.value === id && sessions.value.length) return
    await load(id)
  }

  /**
   * 静默同步会话列表：Agent 新建/回收终端时刷新界面，不打断当前激活终端。
   * 刚创建不久的本地会话即使还不在列表里也保留，避免创建请求与轮询竞态导致标签闪没。
   */
  async function sync(id: string) {
    if (!id || projectId.value !== id || loadedProject.value !== id) return
    let items: TerminalSession[]
    try {
      items = await listTerminalSessions(id)
    } catch {
      return
    }
    if (projectId.value !== id) return
    const remoteIds = new Set(items.map((item) => item.id))
    const fresh = sessions.value.filter(
      (item) => !remoteIds.has(item.id) && Date.now() - item.created_at < SYNC_GRACE,
    )
    const next = fresh.length ? [...items, ...fresh] : items
    if (JSON.stringify(next) === JSON.stringify(sessions.value)) return
    sessions.value = next
    if (!next.some((item) => item.id === activeId.value)) {
      activeId.value = next[0]?.id ?? ''
    }
    syncGroups()
  }

  let syncTimer: number | undefined
  let syncRefs = 0

  /** 终端界面可见时开启轮询；页面不可见时不拉取。 */
  function startSync() {
    syncRefs += 1
    if (syncTimer !== undefined) return
    syncTimer = window.setInterval(() => {
      if (document.hidden) return
      void sync(projectId.value)
    }, SYNC_INTERVAL)
  }

  function stopSync() {
    syncRefs = Math.max(0, syncRefs - 1)
    if (syncRefs > 0 || syncTimer === undefined) return
    window.clearInterval(syncTimer)
    syncTimer = undefined
  }

  async function create(id: string, input: CreateTerminalInput = {}) {
    if (creating.value) return null
    creating.value = true
    try {
      const session = await createTerminalSession(id, input)
      sessions.value = [...sessions.value, session]
      activeId.value = session.id
      loadedProject.value = id
      syncGroups()
      return session
    } finally {
      creating.value = false
    }
  }

  /** 拆分当前终端：新建一个本地终端并追加到当前分组，direction 控制横向或纵向排列。 */
  async function splitActive(id: string, direction: TerminalSplitDirection = 'row') {
    const baseId = activeId.value
    const created = await create(id)
    if (!created) return
    const target = groups.value.find((group) => group.sessionIds.includes(baseId))
    if (target) {
      const index = target.sessionIds.indexOf(baseId)
      const sessionIds = [...target.sessionIds]
      sessionIds.splice(index + 1, 0, created.id)
      target.sessionIds = sessionIds
      target.direction = direction
      groups.value = groups.value.filter(
        (group) => group === target || !group.sessionIds.includes(created.id),
      )
    }
    activeId.value = created.id
  }

  async function close(id: string, sessionId: string) {
    const index = sessions.value.findIndex((item) => item.id === sessionId)
    if (index < 0) return

    const group = groups.value.find((item) => item.sessionIds.includes(sessionId))
    const groupIndex = group?.sessionIds.indexOf(sessionId) ?? -1
    const sibling =
      group && groupIndex >= 0
        ? (group.sessionIds[groupIndex + 1] ?? group.sessionIds[groupIndex - 1]) ?? ''
        : ''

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
      activeId.value = sibling || next[Math.min(index, next.length - 1)]?.id || ''
    }
    syncGroups()
    if (failure) throw failure
  }

  /** 重启：按原连接信息新建会话并就地替换标签。 */
  async function restart(id: string, sessionId: string) {
    const index = sessions.value.findIndex((item) => item.id === sessionId)
    if (index < 0) return
    const target = sessions.value[index]
    // 只读命令条目是一次性命令的记录，不能重启
    if (target.kind === 'command') return

    const created = await createTerminalSession(id, {
      kind: target.kind,
      owner: target.owner,
      title: target.title,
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
    const group = groups.value.find((item) => item.sessionIds.includes(sessionId))
    if (group) {
      group.sessionIds = group.sessionIds.map((item) => (item === sessionId ? created.id : item))
    }
    syncGroups()

    try {
      await closeTerminalSession(id, sessionId)
    } catch {
      // 原会话已不存在时忽略
    }
  }

  /** 关闭当前项目名下的全部 Agent 终端（兜底：自动回收漏掉的标签可以手动清） */
  async function closeAgentSessions(id: string) {
    const targets = sessions.value.filter((item) => item.owner === 'agent')
    for (const target of targets) {
      try {
        await close(id, target.id)
      } catch {
        // 已退出或被后端回收的会话照常从本地列表移除
      }
    }
    return targets.length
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
    groups,
    activeGroup,
    loading,
    creating,
    label,
    load,
    ensureLoaded,
    sync,
    startSync,
    stopSync,
    reset,
    create,
    splitActive,
    close,
    closeAgentSessions,
    restart,
    setActive,
    markExited,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTerminalStore, import.meta.hot))
}
