/** 设置接口：规则、系统提示词与历史版本、终端命令策略。 */

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { HttpError } from '../lib/errors.js'
import { parseBody } from '../lib/validate.js'
import {
  checkCommandPolicy,
  describeCommandPolicy,
  saveCommandPolicy,
} from '../services/agents/commandPolicy.js'
import { getGlobalFileGuard, saveGlobalFileGuard } from '../services/agents/fileGuard.js'
import { projectPath } from '../services/projects.js'
import * as rules from '../services/rules/loader.js'
import * as prompts from '../services/settings/prompts.js'
import { getUiPrefs, saveUiPrefs, UiPrefsPatchSchema } from '../services/settings/uiPrefs.js'
import {
  getSkillPrefs,
  saveSkillPrefs,
  SkillPrefsPatchSchema,
} from '../services/skills/prefs.js'

const PromptSaveSchema = z.object({
  content: z.string().min(1).max(50_000),
  note: z.string().max(200).default(''),
})

const PromptRollbackSchema = z.object({
  version_id: z.number().int().positive(),
})

const RuleSaveSchema = z.object({
  name: z.string().max(80).optional(),
  description: z.string().max(200).optional(),
  content: z.string().min(1).max(20_000),
  enabled: z.boolean().optional(),
})

const CommandPolicySchema = z.object({
  whitelist: z.array(z.string().max(200)).max(200).default([]),
  blacklist: z.array(z.string().max(200)).max(200).default([]),
})

const CommandCheckSchema = z.object({
  command: z.string().min(1).max(4000),
  /** 可选：带上项目 id 时按该项目的生效策略校验（项目层 ∪ 全局层） */
  project_id: z.string().max(200).optional(),
})

const FileGuardSchema = z.object({
  deny: z.array(z.string().max(200)).max(200).default([]),
  allow: z.array(z.string().max(200)).max(200).default([]),
})

const UiPrefsSaveSchema = z.object({
  patch: UiPrefsPatchSchema.default({}),
  /** 调用方改动前的基线时间戳：库里比它新就放弃本次覆盖 */
  updated_at: z.string().max(64).default(''),
})

const SkillPrefsSaveSchema = z.object({
  patch: SkillPrefsPatchSchema.default({}),
  /** 调用方改动前的基线时间戳：库里比它新就放弃本次覆盖 */
  updated_at: z.string().max(64).default(''),
})

function projectRootFromQuery(query: unknown): string | null {
  const raw = (query as { project_id?: unknown } | null)?.project_id
  const projectId = typeof raw === 'string' ? raw.trim() : ''
  if (!projectId) return null
  return projectPath(projectId)
}

function assertRuleSource(raw: string): rules.RuleSource {
  if (raw === 'global' || raw === 'project') return raw
  throw new HttpError(400, '不支持的规则来源')
}

function ruleRootForWrite(source: rules.RuleSource, query: unknown): string | null {
  if (source === 'global') return null
  const root = projectRootFromQuery(query)
  if (!root) throw new HttpError(400, '缺少 project_id，无法管理项目规则')
  return root
}

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  // 系统提示词
  app.get('/settings/prompts', async () => prompts.listPromptDetails())

  app.get('/settings/prompts/:key', async (request) => {
    const { key } = request.params as { key: string }
    return prompts.getPromptDetail(key)
  })

  app.put('/settings/prompts/:key', async (request) => {
    const { key } = request.params as { key: string }
    const body = parseBody(PromptSaveSchema, request.body ?? {})
    return prompts.savePrompt(key, body.content, body.note)
  })

  app.delete('/settings/prompts/:key', async (request) => {
    const { key } = request.params as { key: string }
    return prompts.resetPrompt(key)
  })

  app.get('/settings/prompts/:key/history', async (request) => {
    const { key } = request.params as { key: string }
    return prompts.listPromptVersions(key)
  })

  app.post('/settings/prompts/:key/rollback', async (request) => {
    const { key } = request.params as { key: string }
    const body = parseBody(PromptRollbackSchema, request.body ?? {})
    return prompts.rollbackPrompt(key, body.version_id)
  })

  // 规则：全局位于数据目录 rules，项目位于 .monthdev/rules
  app.get('/settings/rules', async (request) => {
    const root = projectRootFromQuery(request.query)
    return {
      global: rules.loadGlobalRules(),
      project: rules.loadProjectRules(root),
      effective_count: rules.listEffectiveRules(root).length,
    }
  })

  app.put('/settings/rules/:source/:ruleId', async (request) => {
    const { source: rawSource, ruleId } = request.params as { source: string; ruleId: string }
    const source = assertRuleSource(rawSource)
    const body = parseBody(RuleSaveSchema, request.body ?? {})
    return rules.saveRule(source, ruleId, body, ruleRootForWrite(source, request.query))
  })

  app.delete('/settings/rules/:source/:ruleId', async (request, reply) => {
    const { source: rawSource, ruleId } = request.params as { source: string; ruleId: string }
    const source = assertRuleSource(rawSource)
    rules.deleteRule(source, ruleId, ruleRootForWrite(source, request.query))
    return reply.code(204).send()
  })

  // 终端命令策略（全局默认层）
  app.get('/settings/command-policy', async () => describeCommandPolicy())

  app.put('/settings/command-policy', async (request) => {
    const body = parseBody(CommandPolicySchema, request.body ?? {})
    return saveCommandPolicy(body)
  })

  app.post('/settings/command-policy/check', async (request) => {
    const body = parseBody(CommandCheckSchema, request.body ?? {})
    return checkCommandPolicy(body.command, { projectId: body.project_id ?? '' })
  })

  // 文件写入保护（全局默认层；项目层在 /projects/:projectId/file-guard）
  app.get('/settings/file-guard', async () => getGlobalFileGuard())

  app.put('/settings/file-guard', async (request) => {
    const body = parseBody(FileGuardSchema, request.body ?? {})
    return saveGlobalFileGuard(body)
  })

  // 界面偏好（IDE 配置）：前端 localStorage 与这里双写，按 updated_at 后写胜出
  app.get('/settings/ui-prefs', async () => getUiPrefs())

  app.put('/settings/ui-prefs', async (request) => {
    const body = parseBody(UiPrefsSaveSchema, request.body ?? {})
    return saveUiPrefs(body.patch, body.updated_at)
  })

  // 技能可见性偏好（隐藏 / 仅手敲 / 置顶）：同样双写，更新后菜单与提示词里的技能目录都跟着变
  app.get('/settings/skill-prefs', async () => getSkillPrefs())

  app.put('/settings/skill-prefs', async (request) => {
    const body = parseBody(SkillPrefsSaveSchema, request.body ?? {})
    return saveSkillPrefs(body.patch, body.updated_at)
  })
}
