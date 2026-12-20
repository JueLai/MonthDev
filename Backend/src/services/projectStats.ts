/** 项目规模统计：体积、文件数与按语言的代码行数，支持排除配置。 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

import { settings } from '../config.js'
import { EXTENSION_LANGUAGES, isSelfProject, projectPath, SELF_IGNORED_DIRS } from './projects.js'

const CONFIG_RELATIVE = '.monthdev/size.json'
const MAX_FILES = 60_000
const MAX_DURATION_MS = 25_000
const MAX_LINE_FILE_BYTES = 2 * 1024 * 1024
const CACHE_TTL_MS = 60_000

const EXTRA_DEFAULTS = [
  '.monthdev',
  'coverage',
  '.turbo',
  '.cache',
  '.parcel-cache',
  '.svelte-kit',
  '.mvn',
  'vendor',
  'bin',
  'obj',
  '.gradle',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.terraform',
  '.serverless',
]

const LANGUAGE_BY_EXT: Record<string, string> = {
  ...EXTENSION_LANGUAGES,
  toml: 'TOML',
  xml: 'XML',
  ps1: 'PowerShell',
  bat: 'Batch',
  cmd: 'Batch',
  gradle: 'Gradle',
  properties: 'Properties',
  svelte: 'Svelte',
  astro: 'Astro',
}

/** 配置与文档不计入代码行数，只统计体积。 */
const NON_CODE_LANGUAGES = new Set(['JSON', 'Markdown', 'YAML', 'TOML', 'XML', 'Properties'])

export interface LanguageStat {
  language: string
  files: number
  bytes: number
  lines: number
}

export interface ProjectStats {
  total_bytes: number
  total_files: number
  code_files: number
  code_bytes: number
  code_lines: number
  languages: LanguageStat[]
  excluded: string[]
  config_file: string
  config_exists: boolean
  truncated: boolean
  scanned_at: string
  duration_ms: number
}

interface SizeConfig {
  useDefaults?: boolean
  exclude?: string[]
}

interface CacheEntry {
  at: number
  data: ProjectStats
}

const cache = new Map<string, CacheEntry>()

function readConfig(root: string): { config: SizeConfig; exists: boolean } {
  const file = path.join(root, CONFIG_RELATIVE)
  if (!existsSync(file)) return { config: {}, exists: false }
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as unknown
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { config: {}, exists: true }
    const entry = data as Record<string, unknown>
    const exclude = Array.isArray(entry.exclude)
      ? entry.exclude.map((item) => String(item).trim()).filter(Boolean)
      : []
    return {
      config: { useDefaults: entry.useDefaults !== false, exclude },
      exists: true,
    }
  } catch {
    return { config: {}, exists: true }
  }
}

function effectiveExcludes(config: SizeConfig): Set<string> {
  const names = new Set<string>()
  if (config.useDefaults !== false) {
    for (const name of [...settings.ignoredDirs, ...EXTRA_DEFAULTS]) {
      names.add(name.toLowerCase())
    }
  }
  for (const name of config.exclude ?? []) {
    const clean = name.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase()
    if (clean) names.add(clean)
  }
  return names
}

function isExcluded(name: string, relative: string, excludes: Set<string>): boolean {
  const lowerName = name.toLowerCase()
  if (excludes.has(lowerName)) return true
  const lowerPath = relative.toLowerCase()
  for (const entry of excludes) {
    if (entry.includes('/') && (lowerPath === entry || lowerPath.startsWith(`${entry}/`))) {
      return true
    }
  }
  return false
}

function countLines(text: string): number {
  if (!text) return 0
  let lines = 0
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) lines += 1
  }
  if (!text.endsWith('\n')) lines += 1
  return lines
}

async function fileLines(target: string, size: number): Promise<number | null> {
  if (size > MAX_LINE_FILE_BYTES) return null
  try {
    const data = await readFile(target)
    if (data.subarray(0, 4096).includes(0)) return null
    return countLines(data.toString('utf8'))
  } catch {
    return null
  }
}

async function scan(
  root: string,
  config: SizeConfig,
  excludes: Set<string>,
  topLevelIgnores: string[] = []
): Promise<ProjectStats> {
  const started = Date.now()
  const languages = new Map<string, LanguageStat>()
  let totalBytes = 0
  let totalFiles = 0
  let codeFiles = 0
  let codeBytes = 0
  let codeLines = 0
  let truncated = false

  async function walk(directory: string, relative: string): Promise<void> {
    if (truncated) return
    if (Date.now() - started > MAX_DURATION_MS) {
      truncated = true
      return
    }

    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      if (truncated) return
      if (totalFiles >= MAX_FILES) {
        truncated = true
        return
      }

      const childRelative = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) continue

      if (entry.isDirectory()) {
        if (isExcluded(entry.name, childRelative, excludes)) continue
        // 自身项目不统计工作区中的其他项目与运行时数据
        if (relative === '' && topLevelIgnores.includes(entry.name)) continue
        await walk(path.join(directory, entry.name), childRelative)
        continue
      }
      if (!entry.isFile()) continue

      const target = path.join(directory, entry.name)
      let size = 0
      try {
        size = statSync(target, { throwIfNoEntry: false })?.size ?? 0
      } catch {
        continue
      }

      totalFiles += 1
      totalBytes += size

      const language = LANGUAGE_BY_EXT[path.extname(entry.name).toLowerCase().replace(/^\./, '')]
      if (!language || NON_CODE_LANGUAGES.has(language)) continue

      const lines = await fileLines(target, size)
      if (lines === null) continue

      codeFiles += 1
      codeBytes += size
      codeLines += lines

      const current = languages.get(language) ?? { language, files: 0, bytes: 0, lines: 0 }
      current.files += 1
      current.bytes += size
      current.lines += lines
      languages.set(language, current)
    }
  }

  await walk(root, '')

  return {
    total_bytes: totalBytes,
    total_files: totalFiles,
    code_files: codeFiles,
    code_bytes: codeBytes,
    code_lines: codeLines,
    languages: [...languages.values()].sort((left, right) => right.bytes - left.bytes),
    excluded: [...excludes].sort(),
    config_file: CONFIG_RELATIVE,
    config_exists: existsSync(path.join(root, CONFIG_RELATIVE)),
    truncated,
    scanned_at: new Date().toISOString(),
    duration_ms: Date.now() - started,
  }
}

export async function getProjectStats(projectId: string, force = false): Promise<ProjectStats> {
  const root = projectPath(projectId)
  const cached = cache.get(projectId)
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data

  const { config } = readConfig(root)
  const stats = await scan(
    root,
    config,
    effectiveExcludes(config),
    isSelfProject(projectId) ? SELF_IGNORED_DIRS : []
  )
  cache.set(projectId, { at: Date.now(), data: stats })
  return stats
}

/** 生成默认排除配置；已存在时不覆盖。 */
export function ensureStatsConfig(projectId: string): { path: string; created: boolean } {
  const root = projectPath(projectId)
  const file = path.join(root, CONFIG_RELATIVE)
  if (existsSync(file)) return { path: CONFIG_RELATIVE, created: false }

  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(
    file,
    `${JSON.stringify({ useDefaults: true, exclude: [] }, null, 2)}\n`,
    'utf8'
  )
  cache.delete(projectId)
  return { path: CONFIG_RELATIVE, created: true }
}
