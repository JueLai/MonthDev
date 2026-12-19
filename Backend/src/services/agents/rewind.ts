/** 代码页对话回退：恢复指定消息及之后的文件检查点，并按需截断对话。 */

import { projectPath } from '../projects.js'
import * as chatSessions from './chatSessions.js'
import {
  listTurnCheckpointFiles,
  removeTurnCheckpoints,
  restoreTurnCheckpoints,
} from './checkpoints.js'

export interface RewindPreview {
  removed_messages: number
  files: string[]
}

export interface RewindResult {
  removed_messages: number
  restored_files: string[]
  failed_files: Array<{ path: string; error: string }>
}

/** 预览回退到某条用户消息前会删除的消息数与涉及的文件。 */
export function previewRewind(sessionId: string, messageId: string): RewindPreview {
  const userSeq = chatSessions.getUserMessageSeq(sessionId, messageId)
  const turns = chatSessions.listUserMessageIdsFrom(sessionId, userSeq)
  return {
    removed_messages: chatSessions.countMessagesFrom(sessionId, userSeq),
    files: listTurnCheckpointFiles(sessionId, turns),
  }
}

/** 回退到某条用户消息之前：恢复文件（可选）并删除该消息及其后的对话。 */
export function rewindSession(
  sessionId: string,
  messageId: string,
  restoreCode = true
): RewindResult {
  const userSeq = chatSessions.getUserMessageSeq(sessionId, messageId)
  const projectId = chatSessions.getSessionProjectId(sessionId)
  const root = projectPath(projectId)
  const turns = chatSessions.listUserMessageIdsFrom(sessionId, userSeq)

  let restoredFiles: string[] = []
  let failedFiles: Array<{ path: string; error: string }> = []
  if (restoreCode) {
    const result = restoreTurnCheckpoints(root, sessionId, [...turns].reverse())
    restoredFiles = result.files
    failedFiles = result.failed
  }

  const removedMessages = chatSessions.countMessagesFrom(sessionId, userSeq)
  chatSessions.truncateFromUserMessage(sessionId, userSeq)
  removeTurnCheckpoints(sessionId, turns)

  return {
    removed_messages: removedMessages,
    restored_files: restoredFiles,
    failed_files: failedFiles,
  }
}
