/** AI 模型接入配置：保存 OpenAI 兼容接口的 base_url / model / api_key。 */

import { randomUUID } from 'node:crypto'

import { asc, eq } from 'drizzle-orm'

import { settings } from '../config.js'
import { db } from '../db/client.js'
import { aiModels } from '../db/schema.js'
import { HttpError } from '../lib/errors.js'
import { decryptSecret, encryptSecret } from '../lib/fernet.js'

type Row = typeof aiModels.$inferSelect
type Dict = Record<string, unknown>

function nowIso(): string {
  return new Date().toISOString()
}

function toDict(row: Row, apiKey?: string): Dict {
  const data: Dict = {
    id: row.id,
    name: row.name,
    base_url: row.baseUrl || '',
    model: row.model,
    has_api_key: Boolean(row.apiKey),
    created_at: row.createdAt,
  }
  if (apiKey !== undefined) data.api_key = apiKey
  return data
}

export function listModels(): Dict[] {
  return db.select().from(aiModels).orderBy(asc(aiModels.createdAt)).all().map((row) => toDict(row))
}

export function createModel(
  name: string,
  baseUrl: string,
  model: string,
  apiKey: string
): Dict {
  const trimmedName = (name ?? '').trim()
  const trimmedModel = (model ?? '').trim()
  if (!trimmedName) throw new HttpError(400, '请填写模型名称')
  if (!trimmedModel) throw new HttpError(400, '请填写模型 ID')

  const timestamp = nowIso()
  const row: Row = {
    id: randomUUID().replace(/-/g, ''),
    name: trimmedName,
    baseUrl: (baseUrl ?? '').trim(),
    model: trimmedModel,
    apiKey: encryptSecret((apiKey ?? '').trim()),
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(aiModels).values(row).run()
  return toDict(row)
}

export function deleteModel(modelId: string): void {
  const row = db.select().from(aiModels).where(eq(aiModels.id, modelId)).get()
  if (!row) throw new HttpError(404, '模型不存在')
  db.delete(aiModels).where(eq(aiModels.id, modelId)).run()
}

/** 按 ID 取模型配置；未指定时取最早接入的一个；返回空对象表示没有配置。 */
export function resolveModel(modelId = ''): Dict {
  const row = modelId
    ? db.select().from(aiModels).where(eq(aiModels.id, modelId)).get()
    : db.select().from(aiModels).orderBy(asc(aiModels.createdAt)).limit(1).get()
  if (!row) return {}
  return {
    id: row.id,
    name: row.name,
    base_url: row.baseUrl || '',
    model: row.model,
    api_key: decryptSecret(row.apiKey),
    temperature: settings.agentTemperature,
  }
}

/** 优先使用界面接入的模型，其次回退到 .env 中的默认模型。 */
export function effectiveModel(modelId = ''): Dict {
  const model = resolveModel(modelId)
  if (Object.keys(model).length > 0) return model
  if (!modelId && settings.agentModel) {
    return {
      id: '',
      name: '默认模型',
      base_url: settings.agentBaseUrl,
      model: settings.agentModel,
      api_key: settings.agentApiKey,
      temperature: settings.agentTemperature,
    }
  }
  return {}
}
