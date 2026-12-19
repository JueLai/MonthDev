/** 技能上下文收集：按 skill.context 声明注入 Git 改动与当前打开文件。 */

import type { ProcessRunner } from '../execution/index.js'
import { readWorkspaceFile } from '../agents/tools.js'
import type { SkillDef } from './types.js'

const GIT_DIFF_LIMIT = 20_000
const ACTIVE_FILE_LIMIT = 20_000

function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text
  return `${text.slice(0, limit)}\n...[已截断 ${text.length - limit} 字符]`
}

function fileExtension(filePath: string): string {
  const index = filePath.lastIndexOf('.')
  return index === -1 ? '' : filePath.slice(index + 1)
}

async function gitDiffContext(root: string, runner: ProcessRunner): Promise<string> {
  try {
    let result = await runner.run('git diff --no-color', root, 15)
    let content = (result.stdout ?? '').trim()
    if (!content) {
      result = await runner.run('git diff --cached --no-color', root, 15)
      content = (result.stdout ?? '').trim()
    }
    if (!content) return '当前工作区没有未提交的 Git 改动。'
    return truncate(content, GIT_DIFF_LIMIT)
  } catch (error) {
    return `读取 Git 改动失败：${(error as Error).message}`
  }
}

function activeFileContext(root: string, activeFile: string): string {
  const relative = activeFile.trim()
  if (!relative) return '用户当前没有在编辑器中打开文件。'
  try {
    const file = readWorkspaceFile(root, relative, ACTIVE_FILE_LIMIT)
    const language = fileExtension(file.path)
    return `当前打开文件：${file.path}\n\`\`\`${language}\n${file.content}\n\`\`\``
  } catch (error) {
    return `当前打开文件：${relative}\n无法读取该文件：${(error as Error).message}`
  }
}

/** 组装技能所需的上下文块；未声明任何上下文时返回空字符串。 */
export async function buildSkillContext(input: {
  skill: SkillDef
  root: string
  activeFile?: string
  runner: ProcessRunner
}): Promise<string> {
  const { skill, root, activeFile = '', runner } = input
  const sections: string[] = []

  if (skill.context.includes('git_diff')) {
    sections.push(`### 当前 Git 改动\n${await gitDiffContext(root, runner)}`)
  }
  if (skill.context.includes('active_file')) {
    sections.push(`### 当前打开文件\n${activeFileContext(root, activeFile)}`)
  }

  if (sections.length === 0) return ''
  return `【技能上下文】\n${sections.join('\n\n')}\n请结合以上上下文执行当前技能。`
}
