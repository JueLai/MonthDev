/** 接口测试运行记录：按项目落盘，保留最近若干次。 */

import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'

type Dict = Record<string, unknown>

function directory(projectId: string): string {
  const dir = path.join(settings.dataDir, 'api-test-runs', projectId)
  mkdirSync(dir, { recursive: true })
  return dir
}

function listFiles(projectId: string): Array<{ file: string; mtimeMs: number }> {
  const dir = directory(projectId)
  const files: Array<{ file: string; mtimeMs: number }> = []
  for (const entry of readdirSync(dir)) {
    // 与 Python pathlib.Path.glob("*.json") 一致：隐藏文件同样匹配
    if (!entry.endsWith('.json')) continue
    const file = path.join(dir, entry)
    const info = statSync(file, { throwIfNoEntry: false })
    if (!info?.isFile()) continue
    files.push({ file, mtimeMs: info.mtimeMs })
  }
  files.sort((left, right) => right.mtimeMs - left.mtimeMs)
  return files
}

export function save(projectId: string, record: Dict): Dict {
  const saved: Dict = { ...record }
  // 与 Python dict.setdefault 一致：键存在（哪怕是空串）就不覆盖
  if (!Object.prototype.hasOwnProperty.call(saved, 'id')) saved.id = randomUUID().replace(/-/g, '')
  if (!Object.prototype.hasOwnProperty.call(saved, 'created_at')) {
    saved.created_at = new Date().toISOString()
  }

  try {
    writeFileSync(
      path.join(directory(projectId), `${String(saved.id)}.json`),
      JSON.stringify(saved, null, 2),
      'utf8'
    )
  } catch {
    return saved
  }

  const files = listFiles(projectId)
  for (const stale of files.slice(settings.apiTestHistory)) {
    try {
      unlinkSync(stale.file)
    } catch {
      // 清理失败不影响本次结果
    }
  }
  return saved
}

export function listRuns(projectId: string): Dict[] {
  const items: Dict[] = []
  for (const { file } of listFiles(projectId)) {
    let data: unknown
    try {
      data = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      continue
    }
    if (data !== null && typeof data === 'object' && !Array.isArray(data)) items.push(data as Dict)
  }
  return items
}

export function getRun(projectId: string, runId: string): Dict {
  const file = path.join(directory(projectId), `${runId}.json`)
  if (!existsSync(file)) throw new HttpError(404, '运行记录不存在')
  let data: unknown
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new HttpError(500, '运行记录无法解析')
  }
  return data as Dict
}
