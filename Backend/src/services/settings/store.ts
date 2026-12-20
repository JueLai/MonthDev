/** 全局设置键值存储：落 SQLite app_settings 表，供提示词、命令策略等模块共用。 */

import { sqlite } from '../../db/client.js'

export interface SettingRow {
  key: string
  value: string
  updated_at: string
}

export function getSettingRow(key: string): SettingRow | null {
  const row = sqlite
    .prepare('select key, value, updated_at from app_settings where key = ?')
    .get(key) as SettingRow | undefined
  return row ?? null
}

export function getSetting(key: string): string | null {
  return getSettingRow(key)?.value ?? null
}

export function setSetting(key: string, value: string): void {
  sqlite
    .prepare(
      `insert into app_settings (key, value, updated_at) values (?, ?, ?)
       on conflict(key) do update set value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(key, value, new Date().toISOString())
}

export function deleteSetting(key: string): boolean {
  const result = sqlite.prepare('delete from app_settings where key = ?').run(key)
  return result.changes > 0
}
