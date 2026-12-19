import { realpathSync } from 'node:fs'
import path from 'node:path'

import { HttpError } from './errors.js'

export const INVALID_NAME_CHARS = '<>:"\\|?*'
export const MAX_NAME_LENGTH = 120

/** 统一成正斜杠并去掉首尾斜杠。 */
export function normalizeRelative(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function realpathSafe(target: string): string {
  try {
    return realpathSync.native(target)
  } catch {
    // 文件还不存在时无法解析软链，退回归一化路径
    return path.resolve(target)
  }
}

/**
 * 把相对路径解析到 root 内。越界（..、绝对路径、软链逃逸）一律 400。
 * 与 Python 侧 files.resolve_path / git._repo_root 的行为对齐。
 */
export function resolveWithin(root: string, relative: string): string {
  const base = realpathSafe(root)
  const clean = normalizeRelative(relative)
  if (!clean) return base

  const target = path.resolve(base, clean)
  const real = realpathSafe(target)

  const rel = path.relative(base, real)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new HttpError(400, '非法路径')
  }
  return real
}

/** 文件/文件夹名校验：不含分隔符与非法字符。 */
export function validateName(raw: string): string {
  const name = (raw ?? '').trim()
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    throw new HttpError(400, '名称无效')
  }
  if ([...INVALID_NAME_CHARS].some((char) => name.includes(char))) {
    throw new HttpError(400, '名称包含非法字符')
  }
  return name.slice(0, MAX_NAME_LENGTH)
}

/** 项目名清洗：非法字符替换为短横线。 */
export function sanitizeName(raw: string): string {
  let name = (raw ?? '').trim()
  for (const char of INVALID_NAME_CHARS) {
    name = name.split(char).join('-')
  }
  name = name.replace(/^[.\s]+|[.\s]+$/g, '')
  if (!name) {
    throw new HttpError(400, '名称不能为空')
  }
  return name.slice(0, MAX_NAME_LENGTH)
}

/** 返回相对 root 的正斜杠路径。 */
export function relativeTo(root: string, target: string): string {
  return path.relative(root, target).split(path.sep).join('/')
}
