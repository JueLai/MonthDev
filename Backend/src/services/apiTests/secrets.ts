/** 接口测试密钥：加密后存数据库，项目文件里只保留变量名。 */

import { and, eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { apiTestSecrets } from '../../db/schema.js'
import { HttpError } from '../../lib/errors.js'
import { decryptSecret, encryptSecret } from '../../lib/fernet.js'

// Python 侧为 ^[\w.\-]{1,120}$，\w 含 Unicode
const NAME = /^[\p{L}\p{N}_.\-]{1,120}$/u

export function scope(collectionName: string): string {
  return `collection:${collectionName}`.slice(0, 120)
}

function validate(name: unknown): string {
  const key = raw(name).trim()
  if (!NAME.test(key)) throw new HttpError(400, '变量名无效')
  return key
}

function raw(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

export function listNames(projectId: string, scopeKey: string): string[] {
  return db
    .select({ name: apiTestSecrets.name })
    .from(apiTestSecrets)
    .where(and(eq(apiTestSecrets.projectId, projectId), eq(apiTestSecrets.scope, scopeKey)))
    .all()
    .map((row) => row.name)
    .sort()
}

export function load(projectId: string, scopeKey: string): Record<string, string> {
  const rows = db
    .select()
    .from(apiTestSecrets)
    .where(and(eq(apiTestSecrets.projectId, projectId), eq(apiTestSecrets.scope, scopeKey)))
    .all()

  const result: Record<string, string> = {}
  for (const row of rows) result[row.name] = decryptSecret(row.value)
  return result
}

/** 空值表示删除该密钥，避免前端无法区分“留空不变”和“清除”。 */
export function save(
  projectId: string,
  scopeKey: string,
  values: Record<string, unknown>
): string[] {
  for (const [rawName, rawValue] of Object.entries(values ?? {})) {
    const name = validate(rawName)
    const value = raw(rawValue)

    if (!value) {
      db.delete(apiTestSecrets)
        .where(
          and(
            eq(apiTestSecrets.projectId, projectId),
            eq(apiTestSecrets.scope, scopeKey),
            eq(apiTestSecrets.name, name)
          )
        )
        .run()
      continue
    }

    const existing = db
      .select({ name: apiTestSecrets.name })
      .from(apiTestSecrets)
      .where(
        and(
          eq(apiTestSecrets.projectId, projectId),
          eq(apiTestSecrets.scope, scopeKey),
          eq(apiTestSecrets.name, name)
        )
      )
      .get()

    if (existing) {
      db.update(apiTestSecrets)
        .set({ value: encryptSecret(value) })
        .where(
          and(
            eq(apiTestSecrets.projectId, projectId),
            eq(apiTestSecrets.scope, scopeKey),
            eq(apiTestSecrets.name, name)
          )
        )
        .run()
    } else {
      db.insert(apiTestSecrets)
        .values({ projectId, scope: scopeKey, name, value: encryptSecret(value) })
        .run()
    }
  }
  return listNames(projectId, scopeKey)
}

export function renameScope(projectId: string, oldScope: string, newScope: string): void {
  if (oldScope === newScope) return
  db.update(apiTestSecrets)
    .set({ scope: newScope })
    .where(and(eq(apiTestSecrets.projectId, projectId), eq(apiTestSecrets.scope, oldScope)))
    .run()
}
