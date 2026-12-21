/**
 * 项目级治理接口：系统提示词、终端命令策略、文件写入保护。
 * 全部读写 <project>/.monthdev/agent.json 的对应段落（可提交、可 git diff），只对当前项目生效。
 */

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { parseBody } from '../lib/validate.js'
import {
  checkCommandPolicy,
  clearProjectCommandPolicy,
  describeCommandPolicy,
  saveProjectCommandPolicy,
} from '../services/agents/commandPolicy.js'
import {
  clearProjectFileGuardOverride,
  describeFileGuard,
  saveProjectFileGuard,
} from '../services/agents/fileGuard.js'
import * as prompts from '../services/settings/prompts.js'

const PromptSaveSchema = z.object({
  content: z.string().min(1).max(50_000),
  note: z.string().max(200).default(''),
})

const CommandPolicySchema = z.object({
  whitelist: z.array(z.string().max(200)).max(200).default([]),
  blacklist: z.array(z.string().max(200)).max(200).default([]),
  inherit_blacklist: z.boolean().default(true),
})

const CommandCheckSchema = z.object({
  command: z.string().min(1).max(4000),
})

const FileGuardSchema = z.object({
  deny: z.array(z.string().max(200)).max(200).default([]),
  allow: z.array(z.string().max(200)).max(200).default([]),
})

export async function projectGovernanceRoutes(app: FastifyInstance): Promise<void> {
  // 系统提示词（项目覆盖；历史交给 Git，因此没有版本列表与回退）
  app.get('/projects/:projectId/prompts', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return prompts.listPromptDetails(projectId)
  })

  app.get('/projects/:projectId/prompts/:key', async (request) => {
    const { projectId, key } = request.params as { projectId: string; key: string }
    return prompts.getPromptDetail(key, projectId)
  })

  app.put('/projects/:projectId/prompts/:key', async (request) => {
    const { projectId, key } = request.params as { projectId: string; key: string }
    const body = parseBody(PromptSaveSchema, request.body ?? {})
    return prompts.savePrompt(key, body.content, body.note, projectId)
  })

  // 删除项目覆盖 = 恢复为继承全局 / 内置默认
  app.delete('/projects/:projectId/prompts/:key', async (request) => {
    const { projectId, key } = request.params as { projectId: string; key: string }
    return prompts.resetPrompt(key, projectId)
  })

  app.get('/projects/:projectId/prompts/:key/history', async (request) => {
    const { projectId, key } = request.params as { projectId: string; key: string }
    return prompts.listPromptVersions(key, projectId)
  })

  // 终端命令策略（项目层 + 可叠加全局默认层）
  app.get('/projects/:projectId/command-policy', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return describeCommandPolicy(projectId)
  })

  app.put('/projects/:projectId/command-policy', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(CommandPolicySchema, request.body ?? {})
    return saveProjectCommandPolicy(projectId, body)
  })

  app.delete('/projects/:projectId/command-policy', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return clearProjectCommandPolicy(projectId)
  })

  app.post('/projects/:projectId/command-policy/check', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(CommandCheckSchema, request.body ?? {})
    return checkCommandPolicy(body.command, { projectId })
  })

  // 文件写入保护（项目层 + 全局默认层）
  app.get('/projects/:projectId/file-guard', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return describeFileGuard(projectId)
  })

  app.put('/projects/:projectId/file-guard', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(FileGuardSchema, request.body ?? {})
    return saveProjectFileGuard(projectId, body)
  })

  app.delete('/projects/:projectId/file-guard', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return clearProjectFileGuardOverride(projectId)
  })
}
