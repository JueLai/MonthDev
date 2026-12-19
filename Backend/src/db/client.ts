import { mkdirSync } from 'node:fs'
import path from 'node:path'

import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'

import { settings } from '../config.js'
import * as schema from './schema.js'

mkdirSync(path.dirname(settings.dbPath), { recursive: true })

export const sqlite = new Database(settings.dbPath)

// 与 Python 侧一致的四条连接级 PRAGMA
sqlite.pragma('foreign_keys = ON')
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('synchronous = NORMAL')
sqlite.pragma('busy_timeout = 5000')

export const db = drizzle(sqlite, { schema })

/** 读取当前库结构概览，用于启动日志与验收。 */
export function describeDatabase() {
  const tables = sqlite
    .prepare(
      "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name"
    )
    .all() as Array<{ name: string }>

  const counts: Record<string, number> = {}
  for (const { name } of tables) {
    const row = sqlite.prepare(`select count(*) as total from "${name}"`).get() as
      | { total: number }
      | undefined
    counts[name] = row?.total ?? 0
  }

  return {
    path: settings.dbPath,
    pragmas: {
      foreignKeys: sqlite.pragma('foreign_keys', { simple: true }),
      journalMode: sqlite.pragma('journal_mode', { simple: true }),
      busyTimeout: sqlite.pragma('busy_timeout', { simple: true }),
    },
    tables: tables.map((item) => item.name),
    counts,
  }
}

export function closeDatabase(): void {
  sqlite.close()
}
