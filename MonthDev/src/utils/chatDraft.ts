/**
 * 输入框草稿的本地持久化：按 作用域 + 项目 + 会话 存在 localStorage
 * （未落库的新对话用空串会话 ID）。
 * 切换页面（组件卸载）或刷新页面后，可以恢复文本、@ 引用、技能与图片附件。
 */

import { onScopeDispose, watch } from 'vue'

import type { AiChatReference, AiChatScope, AiChatSkillRef } from '../api/aiChat'

export interface ChatDraftSnapshot {
  content: string
  references: AiChatReference[]
  skill: AiChatSkillRef | null
  /** data URL 列表，与输入框里的图片附件结构一致 */
  images: string[]
}

/** 草稿归属：代码页 code、文档页 docs、接口测试页 apitest、终端 AI 对话 terminal */
export type ChatDraftScope = AiChatScope | 'terminal'

export interface ChatDraftBinding {
  /** 当前项目 ID */
  projectId: () => string
  /** 草稿归属，默认 code；不同作用域、不同项目的草稿互不覆盖 */
  scope?: () => ChatDraftScope
  /** 当前会话键：空串表示未落库的新对话 */
  sessionKey: () => string
  /** 这些来源变化时触发保存（文本、引用、技能、图片） */
  watchSource: () => unknown
  /** 读取输入框当前内容 */
  read: () => ChatDraftSnapshot
  /** 把草稿写回输入框 */
  write: (snapshot: ChatDraftSnapshot) => void
}

/** 停止输入多久后保存；写入是同步的本地操作，这里只是避免每个按键都做一次序列化 */
const SAVE_DELAY = 300

const KEY_PREFIX = 'monthdev:chat-draft:'

export function emptyDraftSnapshot(): ChatDraftSnapshot {
  return { content: '', references: [], skill: null, images: [] }
}

function isEmptyDraft(snapshot: ChatDraftSnapshot): boolean {
  return (
    !snapshot.content.trim() &&
    snapshot.references.length === 0 &&
    !snapshot.skill &&
    snapshot.images.length === 0
  )
}

function storageKey(scope: ChatDraftScope, projectId: string, sessionKey: string): string {
  return `${KEY_PREFIX}${scope}:${projectId}:${sessionKey}`
}

function readSnapshot(key: string): ChatDraftSnapshot | null {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(key)
  } catch {
    return null
  }
  if (!raw) return null
  try {
    const data = JSON.parse(raw) as Partial<ChatDraftSnapshot>
    return {
      content: typeof data.content === 'string' ? data.content : '',
      references: Array.isArray(data.references) ? data.references : [],
      skill: data.skill ?? null,
      images: Array.isArray(data.images)
        ? data.images.filter((item): item is string => typeof item === 'string' && item.length > 0)
        : [],
    }
  } catch {
    // 内容损坏时忽略这一份草稿
    return null
  }
}

/** 写入本地草稿：内容为空就删掉；图片太大超出配额时退化为只保留文本、引用与技能 */
function writeSnapshot(key: string, snapshot: ChatDraftSnapshot): void {
  if (isEmptyDraft(snapshot)) {
    try {
      localStorage.removeItem(key)
    } catch {
      // 本地存储不可用时忽略
    }
    return
  }
  try {
    localStorage.setItem(key, JSON.stringify(snapshot))
    return
  } catch {
    // 超出配额（多半是图片）：退回不含图片的草稿
  }
  try {
    localStorage.setItem(key, JSON.stringify({ ...snapshot, images: [] }))
  } catch {
    // 仍然写不进去（存储被禁用或已满），放弃这次保存
  }
}

export function useChatDraft(binding: ChatDraftBinding) {
  let timer: ReturnType<typeof setTimeout> | null = null
  /** 待保存的草稿：记录归属的存储键，切换会话后仍能落回原来那一份 */
  let pending: { key: string; snapshot: ChatDraftSnapshot } | null = null
  /** 最近一次读写的草稿签名，避免重复写入 */
  const saved = new Map<string, string>()
  /** 程序化回填输入框时暂停监听，避免把刚恢复的草稿又存一遍 */
  let suppress = 0

  function slot(projectId: string, key: string): string {
    return storageKey(binding.scope?.() ?? 'code', projectId, key)
  }

  function stopTimer() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  function schedule() {
    if (suppress) return
    const projectId = binding.projectId()
    if (!projectId) return
    const key = slot(projectId, binding.sessionKey())
    // 归属变了（换项目、换会话）：先把上一份待保存的草稿落回它自己的位置
    if (pending && pending.key !== key) flush()
    pending = { key, snapshot: binding.read() }
    stopTimer()
    timer = setTimeout(() => {
      flush()
    }, SAVE_DELAY)
  }

  /** 立刻把待保存的草稿写回它所属的会话（同步写入，页面卸载时也不会丢） */
  function flush(): void {
    stopTimer()
    const job = pending
    pending = null
    if (!job) return

    const signatureValue = JSON.stringify(job.snapshot)
    if (saved.get(job.key) === signatureValue) return
    saved.set(job.key, signatureValue)
    writeSnapshot(job.key, job.snapshot)
  }

  /** 读取当前会话的草稿；输入框已经有内容时不覆盖（避免打断用户正在输入的文本） */
  function load(): void {
    const projectId = binding.projectId()
    if (!projectId) return
    const key = slot(projectId, binding.sessionKey())
    const snapshot = readSnapshot(key)

    saved.set(key, JSON.stringify(snapshot ?? emptyDraftSnapshot()))
    if (!snapshot || isEmptyDraft(snapshot) || !isEmptyDraft(binding.read())) return

    suppress += 1
    try {
      binding.write(snapshot)
    } finally {
      suppress -= 1
    }
  }

  /** 只清空输入框，不动已保存的草稿（切换会话前用，当前内容已先 flush 落盘） */
  function clearLocal(): void {
    stopTimer()
    pending = null
    suppress += 1
    try {
      binding.write(emptyDraftSnapshot())
    } finally {
      suppress -= 1
    }
  }

  /** 清空输入框并删除已保存的草稿（发送成功、取消编辑时用） */
  function clear(): void {
    clearLocal()
    const projectId = binding.projectId()
    if (!projectId) return
    const key = slot(projectId, binding.sessionKey())
    saved.set(key, JSON.stringify(emptyDraftSnapshot()))
    writeSnapshot(key, emptyDraftSnapshot())
  }

  watch(binding.watchSource, schedule, { deep: true, flush: 'sync' })

  // 切换会话：先把上一份内容落回它自己的会话，再拉取新会话的草稿
  watch(
    () => binding.sessionKey(),
    (key, previous) => {
      if (key === previous) return
      flush()
      load()
    },
  )

  // 刷新 / 关闭页面或切到后台时把还没落盘的内容补写一次
  const flushOnLeave = () => flush()
  const flushOnHidden = () => {
    if (document.visibilityState === 'hidden') flush()
  }
  window.addEventListener('pagehide', flushOnLeave)
  window.addEventListener('beforeunload', flushOnLeave)
  document.addEventListener('visibilitychange', flushOnHidden)
  onScopeDispose(() => {
    window.removeEventListener('pagehide', flushOnLeave)
    window.removeEventListener('beforeunload', flushOnLeave)
    document.removeEventListener('visibilitychange', flushOnHidden)
    flush()
  })

  return { load, flush, clear, clearLocal }
}
