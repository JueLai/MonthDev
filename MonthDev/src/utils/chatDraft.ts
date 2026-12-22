/**
 * 输入框草稿的持久化：按 项目 + 会话 读写（未落库的新对话用空串会话 ID），
 * 刷新页面、切换会话后恢复文本、@ 引用、技能与图片附件。
 */

import { onScopeDispose, watch } from 'vue'

import {
  clearAiChatDraft,
  getAiChatDraft,
  saveAiChatDraft,
  type AiChatReference,
  type AiChatScope,
  type AiChatSkillRef,
} from '../api/aiChat'

export interface ChatDraftSnapshot {
  content: string
  references: AiChatReference[]
  skill: AiChatSkillRef | null
  /** data URL 列表，与输入框里的图片附件结构一致 */
  images: string[]
}

export interface ChatDraftBinding {
  /** 当前项目 ID */
  projectId: () => string
  /** 草稿归属：文档页传 docs，未落库新对话的草稿与代码页分开存 */
  scope?: () => AiChatScope
  /** 当前会话键：空串表示未落库的新对话 */
  sessionKey: () => string
  /** 这些来源变化时触发保存（文本、引用、技能、图片） */
  watchSource: () => unknown
  /** 读取输入框当前内容 */
  read: () => ChatDraftSnapshot
  /** 把草稿写回输入框 */
  write: (snapshot: ChatDraftSnapshot) => void
}

/** 停止输入多久后保存，避免每个按键都发一次请求 */
const SAVE_DELAY = 600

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

/** 内容签名：用来判断与已保存的是否一致；图片只比长度与尾部，避免每次键入都比较整段 base64 */
function signature(snapshot: ChatDraftSnapshot): string {
  return JSON.stringify([
    snapshot.content,
    snapshot.references,
    snapshot.skill ?? null,
    snapshot.images.map((item) => `${item.length}:${item.slice(-24)}`),
  ])
}

function imageSignature(images: string[]): string {
  return images.map((item) => `${item.length}:${item.slice(-24)}`).join('|')
}

export function useChatDraft(binding: ChatDraftBinding) {
  let timer: ReturnType<typeof setTimeout> | null = null
  /** 待保存的草稿：记录归属的项目与会话，切换会话后仍能落回原来那一份 */
  let pending: { projectId: string; key: string; snapshot: ChatDraftSnapshot } | null = null
  /** 最近一次落盘/恢复的内容签名，避免重复保存 */
  const saved = new Map<string, string>()
  const savedImages = new Map<string, string>()
  /** 程序化回填输入框时暂停监听，避免把刚恢复的草稿又存一遍 */
  let suppress = 0
  /** 最近一次发起的读取目标，晚到的响应若已过期就丢弃 */
  let loadingSlot = ''

  function slot(projectId: string, key: string): string {
    return `${currentScope()}:${projectId}::${key}`
  }

  function currentScope(): AiChatScope {
    return binding.scope?.() ?? 'code'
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
    pending = { projectId, key: binding.sessionKey(), snapshot: binding.read() }
    stopTimer()
    timer = setTimeout(() => {
      void flush()
    }, SAVE_DELAY)
  }

  /** 立刻把待保存的草稿写回它所属的会话 */
  async function flush(): Promise<void> {
    stopTimer()
    const job = pending
    pending = null
    if (!job) return

    const id = slot(job.projectId, job.key)
    const signatureValue = signature(job.snapshot)
    if (saved.get(id) === signatureValue) return
    saved.set(id, signatureValue)

    const images = job.snapshot.images
    const imagesValue = imageSignature(images)
    const imagesChanged = savedImages.get(id) !== imagesValue
    try {
      await saveAiChatDraft(job.projectId, {
        session_id: job.key,
        scope: currentScope(),
        content: job.snapshot.content,
        references: job.snapshot.references,
        skill: job.snapshot.skill,
        // 图片没有变化时不重复上传，服务端沿用已有附件
        ...(imagesChanged ? { images } : {}),
      })
      if (imagesChanged) savedImages.set(id, imagesValue)
    } catch {
      // 保存失败时清掉签名，下一次输入还能重试
      saved.delete(id)
    }
  }

  /** 读取当前会话的草稿；输入框已经有内容时不覆盖（避免打断用户正在输入的文本） */
  async function load(): Promise<void> {
    const projectId = binding.projectId()
    if (!projectId) return
    const key = binding.sessionKey()
    const id = slot(projectId, key)
    loadingSlot = id

    let draft: Awaited<ReturnType<typeof getAiChatDraft>>
    try {
      draft = await getAiChatDraft(projectId, key, currentScope())
    } catch {
      return
    }
    // 期间又切了会话或换了项目，这份响应已经过期
    if (loadingSlot !== id || binding.projectId() !== projectId || binding.sessionKey() !== key) {
      return
    }

    const snapshot: ChatDraftSnapshot = {
      content: draft.content ?? '',
      references: Array.isArray(draft.references) ? draft.references : [],
      skill: draft.skill ?? null,
      images: Array.isArray(draft.images) ? draft.images.filter(Boolean) : [],
    }
    saved.set(id, signature(snapshot))
    savedImages.set(id, imageSignature(snapshot.images))
    if (isEmptyDraft(snapshot) || !isEmptyDraft(binding.read())) return

    suppress += 1
    try {
      binding.write(snapshot)
    } finally {
      suppress -= 1
    }
  }

  /** 只清空输入框，不动服务端草稿（切换会话前用，当前内容已先 flush 落盘） */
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

  /** 清空输入框并删除服务端草稿（发送成功、取消编辑时用） */
  async function clear(): Promise<void> {
    stopTimer()
    pending = null
    suppress += 1
    try {
      binding.write(emptyDraftSnapshot())
    } finally {
      suppress -= 1
    }
    const projectId = binding.projectId()
    const key = binding.sessionKey()
    if (!projectId) return
    const id = slot(projectId, key)
    saved.set(id, signature(emptyDraftSnapshot()))
    savedImages.delete(id)
    try {
      await clearAiChatDraft(projectId, key, currentScope())
    } catch {
      saved.delete(id)
    }
  }

  watch(binding.watchSource, schedule, { deep: true, flush: 'sync' })

  // 切换会话：先把上一份内容落回它自己的会话，再拉取新会话的草稿
  watch(
    () => binding.sessionKey(),
    async (key, previous) => {
      if (key === previous) return
      await flush()
      await load()
    },
  )

  const flushOnLeave = () => {
    void flush()
  }
  window.addEventListener('pagehide', flushOnLeave)
  window.addEventListener('visibilitychange', flushOnLeave)
  onScopeDispose(() => {
    window.removeEventListener('pagehide', flushOnLeave)
    window.removeEventListener('visibilitychange', flushOnLeave)
    void flush()
  })

  return { load, flush, clear, clearLocal }
}
