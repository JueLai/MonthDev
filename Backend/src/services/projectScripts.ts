/** 项目脚本：用户在 MonthDev 里维护的本地文件引用或内联命令。 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { HttpError } from '../lib/errors.js'
import { projectPath } from './projects.js'

export type ScriptKind = 'file' | 'custom'

export interface ProjectScript {
  id: string
  name: string
  kind: ScriptKind
  /** 实际发送给终端的命令 */
  command: string
  /** 引用本地脚本文件时的项目内相对路径 */
  file: string
  detail: string
}

export interface ProjectScriptList {
  scripts: ProjectScript[]
  config_file: string
  config_exists: boolean
}

export interface ScriptInput {
  name: string
  kind: ScriptKind
  path?: string
  command?: string
}

/** 脚本配置的项目内相对路径（控制面板写入的就是这个文件）。 */
export const SCRIPTS_CONFIG_RELATIVE = '.monthdev/scripts.json'
const CONFIG_RELATIVE = SCRIPTS_CONFIG_RELATIVE
const MAX_SCRIPTS = 60
const MAX_CONFIG_BYTES = 512 * 1024

interface StoredEntry {
  name: string
  kind: ScriptKind
  path: string
  command: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function readEntries(root: string): StoredEntry[] {
  const file = path.join(root, CONFIG_RELATIVE)
  const info = statSync(file, { throwIfNoEntry: false })
  if (!info?.isFile() || info.size > MAX_CONFIG_BYTES) return []

  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as unknown
    const list = Array.isArray(data)
      ? data
      : data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).scripts)
        ? ((data as Record<string, unknown>).scripts as unknown[])
        : []

    const entries: StoredEntry[] = []
    for (const item of list) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const entry = item as Record<string, unknown>
      const name = String(entry.name ?? '').trim()
      const kind = entry.kind === 'file' ? 'file' : 'custom'
      const filePath = String(entry.path ?? '').trim()
      const command = String(entry.command ?? '').trim()

      if (kind === 'file' ? !filePath : !command) continue
      entries.push({
        name: (name || filePath || command).slice(0, 80),
        kind,
        path: filePath.slice(0, 500),
        command: command.slice(0, 2000),
      })
      if (entries.length >= MAX_SCRIPTS) break
    }
    return entries
  } catch {
    return []
  }
}

function writeEntries(root: string, entries: StoredEntry[]): void {
  const file = path.join(root, CONFIG_RELATIVE)
  mkdirSync(path.dirname(file), { recursive: true })
  const payload = {
    updated_at: nowIso(),
    scripts: entries.map((entry) => ({
      name: entry.name,
      kind: entry.kind,
      path: entry.path,
      command: entry.command,
    })),
  }
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
}

/** 引用本地文件时按扩展名生成执行命令。 */
function fileCommand(relative: string): string {
  const extension = path.extname(relative).toLowerCase()
  if (extension === '.ps1') {
    return `powershell -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${relative}"`
  }
  if (extension === '.sh') return `bash "${relative}"`
  if (extension === '.bat' || extension === '.cmd') return `cmd /c "${relative}"`
  return `"${relative}"`
}

function toScript(entry: StoredEntry, index: number): ProjectScript {
  const command = entry.kind === 'file' ? fileCommand(entry.path) : entry.command
  return {
    id: `script:${index}`,
    name: entry.name,
    kind: entry.kind,
    command,
    file: entry.kind === 'file' ? entry.path : CONFIG_RELATIVE,
    detail: entry.kind === 'file' ? entry.path : entry.command.slice(0, 300),
  }
}

function normalizeInput(root: string, input: ScriptInput): StoredEntry {
  const name = input.name.trim()
  if (!name) throw new HttpError(400, '请填写脚本名称')

  if (input.kind === 'file') {
    const raw = (input.path ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
    if (!raw) throw new HttpError(400, '请填写脚本文件路径')
    if (raw.includes('..')) throw new HttpError(400, '脚本文件必须在项目内')

    const target = path.resolve(root, raw)
    const info = statSync(target, { throwIfNoEntry: false })
    if (!info?.isFile()) throw new HttpError(400, '脚本文件不存在')

    return { name: name.slice(0, 80), kind: 'file', path: raw, command: '' }
  }

  const command = (input.command ?? '').trim()
  if (!command) throw new HttpError(400, '请填写脚本命令')
  return { name: name.slice(0, 80), kind: 'custom', path: '', command: command.slice(0, 2000) }
}

export function listProjectScripts(projectId: string): ProjectScriptList {
  const root = projectPath(projectId)
  return {
    scripts: readEntries(root).map(toScript),
    config_file: CONFIG_RELATIVE,
    config_exists: existsSync(path.join(root, CONFIG_RELATIVE)),
  }
}

export function createProjectScript(projectId: string, input: ScriptInput): ProjectScriptList {
  const root = projectPath(projectId)
  const entries = readEntries(root)
  if (entries.length >= MAX_SCRIPTS) {
    throw new HttpError(400, `脚本最多 ${MAX_SCRIPTS} 个`)
  }
  entries.push(normalizeInput(root, input))
  writeEntries(root, entries)
  return listProjectScripts(projectId)
}

export function updateProjectScript(
  projectId: string,
  scriptId: string,
  input: ScriptInput
): ProjectScriptList {
  const root = projectPath(projectId)
  const index = parseIndex(scriptId)
  const entries = readEntries(root)
  if (index < 0 || index >= entries.length) throw new HttpError(404, '脚本不存在')

  entries[index] = normalizeInput(root, input)
  writeEntries(root, entries)
  return listProjectScripts(projectId)
}

/** 删除只移除这条引用关系，不改动脚本文件本身。 */
export function deleteProjectScript(projectId: string, scriptId: string): ProjectScriptList {
  const root = projectPath(projectId)
  const index = parseIndex(scriptId)
  const entries = readEntries(root)
  if (index < 0 || index >= entries.length) throw new HttpError(404, '脚本不存在')

  entries.splice(index, 1)
  writeEntries(root, entries)
  return listProjectScripts(projectId)
}

function parseIndex(scriptId: string): number {
  const raw = scriptId.startsWith('script:') ? scriptId.slice('script:'.length) : scriptId
  const index = Number.parseInt(raw, 10)
  return Number.isInteger(index) ? index : -1
}
