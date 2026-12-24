import path from 'node:path'

import { settings } from '../config.js'

/**
 * 目录拷贝过滤：跳过依赖与构建产物目录，但默认保留 .git。
 *
 * .git 也在 ignoredDirs 里，按目录名一律跳过的话，拷出来的目录（导入的本地项目、
 * 复制出的文件夹）就没有自己的仓库了 —— 项目目录就在月台仓库的 WorkSpace/ 下，
 * 这些项目里的 git 会一路向上找到月台自身的仓库，把项目 git（面板、终端、AI）全指到月台。
 *
 * 返回 sourceRoot 下的路径是否拷贝；.git（目录，或 submodule / worktree 的 .git 文件）
 * 命中后连同其内部一起保留，忽略目录内部一律跳过。
 * keepGit 为 false 时按普通忽略目录处理，只拷工作区文件。
 */
export function copyFilter(
  sourceRoot: string,
  options: { keepGit?: boolean } = {}
): (sourcePath: string) => boolean {
  const keepGit = options.keepGit !== false
  return (sourcePath) => {
    const relative = path.relative(sourceRoot, sourcePath)
    if (!relative) return true
    for (const segment of relative.split(path.sep)) {
      if (segment === '.git') return keepGit
      if (settings.ignoredDirs.includes(segment)) return false
    }
    return true
  }
}
