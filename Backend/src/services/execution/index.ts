/** 执行后端工厂：当前只实现本机执行，后续可在此增加容器实现。 */

import { settings } from '../../config.js'
import type { ProcessRunner, WorkspaceManager } from './base.js'
import { LocalProcessRunner, LocalWorkspaceManager } from './local.js'

export type { CommandResult, ProcessRunner, WorkspaceManager } from './base.js'

export function createExecution(): { runner: ProcessRunner; workspace: WorkspaceManager } {
  const backend = (settings.executionBackend || 'local').trim().toLowerCase()
  if (backend === 'local' || backend === 'windows') {
    return { runner: new LocalProcessRunner(), workspace: new LocalWorkspaceManager() }
  }
  throw new Error(`暂不支持的执行后端：${settings.executionBackend}`)
}
