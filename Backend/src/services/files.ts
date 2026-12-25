import { spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import {
  cp,
  mkdir,
  readFile as readFileBytes,
  readdir,
  rename,
  rm,
  writeFile as writeTextFile,
} from 'node:fs/promises'
import path from 'node:path'

import { settings } from '../config.js'
import { copyFilter } from '../lib/copyFilter.js'
import { HttpError } from '../lib/errors.js'
import { relativeTo, resolveWithin, validateName } from '../lib/paths.js'
import { isSelfProject, projectPath, refreshProject, SELF_IGNORED_DIRS } from './projects.js'

export function resolvePath(projectId: string, relative: string): string {
  const root = projectPath(projectId)
  return resolveWithin(root, relative)
}

function quotePowerShell(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/**
 * Windows：explorer.exe 由后台进程启动时，窗口常被系统前台锁挡住，只出现在任务栏而不弹出。
 * 这里通过 PowerShell 打开资源管理器，再用 Win32 API 还原并激活对应窗口。
 */
function revealOnWindows(target: string, isDirectory: boolean): void {
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class MonthDevWin32 { [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo); }'
$target = ${quotePowerShell(target)}
$isDir = $${isDirectory ? 'true' : 'false'}
if ($isDir) { $launchArgs = '"' + $target + '"' } else { $launchArgs = '/select,"' + $target + '"' }
Start-Process -FilePath 'explorer.exe' -ArgumentList $launchArgs
$folder = if ($isDir) { $target } else { Split-Path -Parent $target }
$shell = New-Object -ComObject Shell.Application
for ($i = 0; $i -lt 24; $i++) {
  Start-Sleep -Milliseconds 250
  $win = @($shell.Windows()) | Where-Object { $_.Document -and $_.Document.Folder -and $_.Document.Folder.Self.Path -ieq $folder } | Select-Object -First 1
  if ($win) {
    $hwnd = [IntPtr]$win.HWND
    [MonthDevWin32]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
    [MonthDevWin32]::ShowWindowAsync($hwnd, 9) | Out-Null
    [MonthDevWin32]::SetForegroundWindow($hwnd) | Out-Null
    [MonthDevWin32]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
    [MonthDevWin32]::ShowWindowAsync($hwnd, 9) | Out-Null
    [MonthDevWin32]::SetForegroundWindow($hwnd) | Out-Null
    break
  }
}
`
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  // 注意：Windows 下 detached + windowsHide 会导致 PowerShell 静默不执行，这里不能加 detached
  spawn(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { stdio: 'ignore', windowsHide: true }
  ).unref()
}

/** 在系统文件管理器中定位文件或打开目录（Windows 资源管理器 / macOS 访达 / Linux 文件管理器）。 */
export function revealInExplorer(projectId: string, relative = ''): void {
  const target = resolvePath(projectId, relative)
  const info = statSync(target, { throwIfNoEntry: false })
  if (!info) throw new HttpError(404, '文件或目录不存在')

  if (process.platform === 'win32') {
    revealOnWindows(target, info.isDirectory())
    return
  }

  if (process.platform === 'darwin') {
    const args = info.isDirectory() ? [target] : ['-R', target]
    spawn('open', args, { detached: true, stdio: 'ignore' }).unref()
    return
  }

  const dir = info.isDirectory() ? target : path.dirname(target)
  spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref()
}

function sortEntries(a: { name: string; isFile: boolean }, b: { name: string; isFile: boolean }): number {
  const aFile = a.isFile ? 1 : 0
  const bFile = b.isFile ? 1 : 0
  if (aFile !== bFile) return aFile - bFile
  const left = a.name.toLowerCase()
  const right = b.name.toLowerCase()
  return left < right ? -1 : left > right ? 1 : 0
}

export interface TreeNode {
  name: string
  path: string
  type: 'file' | 'directory'
  children?: TreeNode[]
  /** 目录的子条目还没列全：前端展开时按 ?path= 单独拉一次（节点预算/深度上限截断或尚未展到） */
  lazy?: boolean
}

interface TreeEntry {
  name: string
  isFile: boolean
}

/**
 * 读一个目录里要展示的条目（已排序、已过滤忽略项）。
 * 过滤规则与 IgnoreDirs / 自身项目的顶层忽略 / .pyc .log 保持一致。
 */
async function readTreeEntries(current: string, relative: string, self: boolean): Promise<TreeEntry[]> {
  let entries
  try {
    entries = await readdir(current, { withFileTypes: true })
  } catch {
    return []
  }

  const items = entries
    .map((entry) => ({ name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory() }))
    .filter((item) => item.isDirectory || item.isFile)
  items.sort(sortEntries)

  const result: TreeEntry[] = []
  for (const item of items) {
    const { name } = item
    if (item.isDirectory && settings.ignoredDirs.includes(name)) continue
    // 自身项目不展示工作区里的其他项目、运行数据与本地配置
    if (item.isDirectory && self && relative === '' && SELF_IGNORED_DIRS.includes(name)) continue
    if (item.isFile && ['.pyc', '.log'].includes(path.extname(name).toLowerCase())) continue
    result.push({ name, isFile: item.isFile })
  }
  return result
}

export async function buildTree(projectId: string): Promise<TreeNode[]> {
  const root = projectPath(projectId)
  const self = isSelfProject(projectId)

  const toNode = (parentRelative: string, entry: TreeEntry): TreeNode => {
    const relative = parentRelative ? `${parentRelative}/${entry.name}` : entry.name
    return entry.isFile
      ? { name: entry.name, path: relative, type: 'file' }
      : // children 先置空并标 lazy，子条目真的读完了才去掉；预算提前耗尽时保持 lazy，
        // 前端展开它时再按 path 补拉完整的一层
        { name: entry.name, path: relative, type: 'directory', children: [], lazy: true }
  }

  // 第一层不受节点预算限制：一级目录与文件必须完整，否则目录树看起来「少了目录」
  // （原来是深度优先 + 全局预算，前面的子树吃满预算后，字母序靠后的顶层目录会被整块丢掉）
  const topEntries = await readTreeEntries(root, '', self)
  const nodes = topEntries.map((entry) => toNode('', entry))

  // 更深层按广度优先展开：先把同一层的目录都铺开一层，预算耗尽只是不再往下展开，
  // 已经列出的节点不会丢；未展开的目录 children 为空数组，和到深度上限时的形态一致
  let count = nodes.length
  const pending: { node: TreeNode; directory: string; depth: number }[] = []
  for (const node of nodes) {
    if (node.type === 'directory') {
      pending.push({ node, directory: path.join(root, node.name), depth: 0 })
    }
  }

  while (pending.length > 0) {
    if (count >= settings.maxTreeNodes) break
    const item = pending.shift()!
    if (item.depth + 1 >= settings.maxTreeDepth) continue

    const children = await readTreeEntries(item.directory, item.node.path, self)
    let exhausted = false
    for (const entry of children) {
      if (count >= settings.maxTreeNodes) {
        exhausted = true
        break
      }
      count += 1
      const child = toNode(item.node.path, entry)
      item.node.children!.push(child)
      if (child.type === 'directory') {
        pending.push({
          node: child,
          directory: path.join(item.directory, entry.name),
          depth: item.depth + 1,
        })
      }
    }
    // 这一层只有完全列完才清掉 lazy：中途被预算截断时 children 是不完整的，前端会重新拉
    if (!exhausted) delete item.node.lazy
  }

  return nodes
}

/**
 * 列一个目录的直接子条目（不含孙辈）：目录树懒加载时按 path 调用。
 * 返回的目录节点一律带 lazy，展开时再拉一层。
 */
export async function listTreeDir(projectId: string, relative: string): Promise<TreeNode[]> {
  const root = projectPath(projectId)
  const self = isSelfProject(projectId)
  const dirRelative = relative.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const target = dirRelative ? resolveWithin(root, dirRelative) : root
  const info = statSync(target, { throwIfNoEntry: false })
  if (!info?.isDirectory()) throw new HttpError(404, '目录不存在')

  const entries = await readTreeEntries(target, dirRelative, self)
  return entries.map((entry) => {
    const entryPath = dirRelative ? `${dirRelative}/${entry.name}` : entry.name
    return entry.isFile
      ? { name: entry.name, path: entryPath, type: 'file' }
      : { name: entry.name, path: entryPath, type: 'directory', children: [], lazy: true }
  })
}

export async function readFile(
  projectId: string,
  relative: string
): Promise<{ path: string; content: string; has_bom: boolean }> {
  const root = projectPath(projectId)
  const target = resolvePath(projectId, relative)
  const info = statSync(target, { throwIfNoEntry: false })

  if (!info?.isFile()) throw new HttpError(404, '文件不存在')
  if (info.size > settings.maxFileSize) {
    throw new HttpError(413, `文件超过 ${Math.floor(settings.maxFileSize / 1024)} KB，暂不支持预览`)
  }

  const data = await readFileBytes(target)

  if (data.subarray(0, 4096).includes(0)) {
    throw new HttpError(415, '二进制文件暂不支持预览')
  }

  let content: string
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    throw new HttpError(415, '文件编码不是 UTF-8，暂不支持预览')
  }

  const hasBom =
    data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf
  return { path: relativeTo(root, target), content, has_bom: hasBom }
}

export function previewPath(projectId: string, relative: string): string {
  const target = resolvePath(projectId, relative)
  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) {
    throw new HttpError(404, '文件不存在')
  }
  return target
}

export async function writeFile(
  projectId: string,
  relative: string,
  content: string
): Promise<{ path: string }> {
  const root = projectPath(projectId)
  const target = resolvePath(projectId, relative)

  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) {
    throw new HttpError(404, '文件不存在')
  }
  if (Buffer.byteLength(content, 'utf8') > settings.maxFileSize) {
    throw new HttpError(413, `文件超过 ${Math.floor(settings.maxFileSize / 1024)} KB，暂不支持保存`)
  }

  await writeTextFile(target, content, 'utf8')
  await refreshProject(projectId)
  return { path: relativeTo(root, target) }
}

export async function createEntry(
  projectId: string,
  parent: string,
  rawName: string,
  entryType: 'file' | 'directory'
): Promise<{ path: string; type: 'file' | 'directory' }> {
  const root = projectPath(projectId)
  const parentPath = resolvePath(projectId, parent)

  if (!statSync(parentPath, { throwIfNoEntry: false })?.isDirectory()) {
    throw new HttpError(400, '父级不是目录')
  }

  const name = validateName(rawName)
  const target = path.join(parentPath, name)
  if (existsSync(target)) throw new HttpError(409, '同名文件或文件夹已存在')

  if (entryType === 'directory') {
    await mkdir(target)
  } else {
    await writeTextFile(target, '', 'utf8')
  }

  await refreshProject(projectId)
  return { path: relativeTo(root, target), type: entryType }
}

export async function renameEntry(
  projectId: string,
  relative: string,
  rawName: string
): Promise<{ path: string }> {
  const root = projectPath(projectId)
  const source = resolvePath(projectId, relative)

  if (!existsSync(source)) throw new HttpError(404, '文件或文件夹不存在')
  if (source === root) throw new HttpError(400, '不能重命名项目根目录')

  const newName = validateName(rawName)
  if (newName === path.basename(source)) {
    return { path: relativeTo(root, source) }
  }

  const target = path.join(path.dirname(source), newName)
  if (existsSync(target) && target.toLowerCase() !== source.toLowerCase()) {
    throw new HttpError(409, '同名文件或文件夹已存在')
  }

  await rename(source, target)
  await refreshProject(projectId)
  return { path: relativeTo(root, target) }
}

export async function deleteEntry(projectId: string, relative: string): Promise<void> {
  const root = projectPath(projectId)
  const target = resolvePath(projectId, relative)

  if (target === root) throw new HttpError(400, '不能删除项目根目录')
  if (!existsSync(target)) throw new HttpError(404, '文件或文件夹不存在')

  await rm(target, { recursive: true, force: true })
  await refreshProject(projectId)
}

/** 上传文件名清洗：丢掉路径部分、替换 Windows 非法字符，并保留扩展名做长度截断。 */
function sanitizeUploadName(raw: string): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? ''
  const cleaned = base
    // 控制字符与各平台保留字符统一换成短横线
    .replace(/[\u0000-\u001f<>:"|?*]/g, '-')
    // Windows 不允许文件名以点或空格结尾
    .replace(/[.\s]+$/g, '')
    .trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new HttpError(400, '文件名无效')
  }
  if (cleaned.length <= 120) return cleaned

  const extension = path.extname(cleaned).slice(0, 20)
  const stem = cleaned.slice(0, cleaned.length - extension.length)
  return `${stem.slice(0, 120 - extension.length)}${extension}`
}

/** 同名文件已存在时追加 (2)、(3)…，上传不覆盖项目里已有的文件。 */
function uniqueUploadName(directory: string, name: string): string {
  if (!existsSync(path.join(directory, name))) return name

  const extension = path.extname(name)
  const stem = name.slice(0, name.length - extension.length)
  let index = 2
  let candidate = `${stem} (${index})${extension}`
  while (existsSync(path.join(directory, candidate))) {
    index += 1
    candidate = `${stem} (${index})${extension}`
  }
  return candidate
}

/**
 * 把外部文件（浏览器拖入）写入项目内的指定目录，本质是复制到工作目录下。
 * 同名文件自动改用带序号的名称，返回实际落盘路径。
 */
export async function uploadFile(
  projectId: string,
  directory: string,
  rawName: string,
  data: Buffer
): Promise<{ path: string; name: string; renamed: boolean }> {
  const root = projectPath(projectId)
  const destDir = resolvePath(projectId, directory)

  if (!statSync(destDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new HttpError(400, '目标不是目录')
  }
  if (data.length === 0) throw new HttpError(400, '文件内容为空')
  if (data.length > settings.maxUploadSize) {
    throw new HttpError(413, `文件超过 ${Math.floor(settings.maxUploadSize / (1024 * 1024))} MB`)
  }

  const name = sanitizeUploadName(rawName)
  const finalName = uniqueUploadName(destDir, name)
  const target = path.join(destDir, finalName)

  await writeTextFile(target, data)
  await refreshProject(projectId)
  return { path: relativeTo(root, target), name: finalName, renamed: finalName !== name }
}

function uniqueCopyName(source: string, directory: string): string {
  const isFile = statSync(source, { throwIfNoEntry: false })?.isFile() ?? false
  const stem = isFile ? path.basename(source, path.extname(source)) : path.basename(source)
  const suffix = isFile ? path.extname(source) : ''

  let candidate = `${stem} copy${suffix}`
  let index = 2
  while (existsSync(path.join(directory, candidate))) {
    candidate = `${stem} copy ${index}${suffix}`
    index += 1
  }
  return candidate
}

export async function transferEntry(
  projectId: string,
  source: string,
  target: string,
  mode: 'copy' | 'move'
): Promise<{ path: string }> {
  const root = projectPath(projectId)
  const src = resolvePath(projectId, source)
  const destDir = resolvePath(projectId, target)

  if (!existsSync(src)) throw new HttpError(404, '源文件或文件夹不存在')
  if (src === root) throw new HttpError(400, '不能移动项目根目录')
  if (!statSync(destDir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new HttpError(400, '目标不是目录')
  }

  const relativeToSrc = path.relative(src, destDir)
  if (destDir === src || (!relativeToSrc.startsWith('..') && !path.isAbsolute(relativeToSrc))) {
    throw new HttpError(400, '不能复制到自身目录内')
  }

  let destination = path.join(destDir, path.basename(src))

  if (mode === 'move') {
    if (existsSync(destination)) throw new HttpError(409, '目标目录下已有同名文件或文件夹')
    try {
      await rename(src, destination)
    } catch {
      // 跨盘移动时 rename 会失败，退回复制后删除
      await cp(src, destination, { recursive: true })
      await rm(src, { recursive: true, force: true })
    }
  } else {
    if (existsSync(destination)) {
      destination = path.join(destDir, uniqueCopyName(src, destDir))
    }
    const isDirectory = statSync(src, { throwIfNoEntry: false })?.isDirectory() ?? false
    if (isDirectory) {
      await cp(src, destination, {
        recursive: true,
        // 保留 .git，否则复制出来的文件夹不再是一个仓库（详见 copyFilter）
        filter: copyFilter(src),
      })
    } else {
      await cp(src, destination)
    }
  }

  await refreshProject(projectId)
  return { path: relativeTo(root, destination) }
}
