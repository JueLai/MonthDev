import type { AiChatMessageDto, AiChatReference, AiChatSessionDetail } from '../api/aiChat'

function formatTime(value: string) {
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return value
  const pad = (num: number) => String(num).padStart(2, '0')
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())} ${pad(time.getHours())}:${pad(time.getMinutes())}`
}

function extractReferences(blocks: unknown[]): AiChatReference[] {
  const result: AiChatReference[] = []
  for (const raw of blocks) {
    if (!raw || typeof raw !== 'object') continue
    const block = raw as Record<string, unknown>
    if (block.type !== 'reference' || !block.ref || typeof block.ref !== 'object') continue
    const ref = block.ref as Record<string, unknown>
    const type = ref.type === 'selection' ? 'selection' : ref.type === 'file' ? 'file' : ''
    const path = String(ref.path ?? '').trim()
    if (!type || !path) continue
    result.push({
      type,
      path,
      ...(typeof ref.start_line === 'number' ? { start_line: ref.start_line } : {}),
      ...(typeof ref.end_line === 'number' ? { end_line: ref.end_line } : {}),
    })
  }
  return result
}

function extractSkill(blocks: unknown[]): { name: string; slash?: string } | null {
  for (const raw of blocks) {
    if (!raw || typeof raw !== 'object') continue
    const block = raw as Record<string, unknown>
    if (block.type !== 'skill') continue
    const name = String(block.name ?? '').trim()
    if (!name) continue
    const slash = String(block.slash ?? '').trim()
    return { name, ...(slash ? { slash } : {}) }
  }
  return null
}

function referenceText(ref: AiChatReference) {
  if (ref.type === 'selection') {
    const from = ref.start_line ?? 0
    const to = ref.end_line ?? from
    return `- 引用代码选区：\`${ref.path}\`（第 ${from}-${to} 行）`
  }
  return `- 引用文件：\`${ref.path}\``
}

function codeFence(text: string, lang = '') {
  const body = text.replace(/\r?\n$/, '')
  return `\`\`\`${lang}\n${body}\n\`\`\``
}

function formatAssistantBlocks(blocks: unknown[]) {
  const parts: string[] = []
  for (const raw of blocks) {
    if (!raw || typeof raw !== 'object') continue
    const block = raw as Record<string, unknown>
    const type = String(block.type ?? '')
    if (type === 'text') {
      const text = String(block.text ?? '').trim()
      if (text) parts.push(text)
      continue
    }
    if (type === 'think') {
      const text = String(block.text ?? '').trim()
      if (text) parts.push(`<details>\n<summary>思考过程</summary>\n\n${text}\n\n</details>`)
      continue
    }
    if (type !== 'tool') continue

    const title = String(block.title ?? '工具调用')
    const summary = String(block.summary ?? '').trim()
    const state = String(block.state ?? '')
    const stateLabel = state === 'error' ? '（失败）' : state === 'stopped' ? '（已停止）' : ''
    parts.push(`- **${title}**${summary ? `：${summary}` : ''}${stateLabel}`)

    const detail = block.detail
    if (!detail || typeof detail !== 'object') continue
    const data = detail as Record<string, unknown>
    if (typeof data.command === 'string' && data.command.trim()) {
      parts.push(`\n命令：\n${codeFence(data.command, 'bash')}`)
    }
    if (Array.isArray(data.webResults) && data.webResults.length) {
      const links = data.webResults
        .map((item, index) => {
          if (!item || typeof item !== 'object') return ''
          const row = item as Record<string, unknown>
          const url = String(row.url ?? '')
          if (!/^https?:\/\//i.test(url)) return ''
          const title = String(row.title ?? url).replace(/[\[\]]/g, '')
          const meta = [String(row.publishedAt ?? ''), Array.isArray(row.engines) ? row.engines.join('/') : '']
            .filter(Boolean)
            .join(' · ')
          return `${index + 1}. [${title}](${url})${meta ? ` — ${meta}` : ''}`
        })
        .filter(Boolean)
      if (links.length) parts.push(`\n结果：\n${links.join('\n')}`)
      continue
    }
    if (Array.isArray(data.output) && data.output.length) {
      parts.push(`\n输出：\n${codeFence(data.output.map(String).join('\n'))}`)
    }
    if (Array.isArray(data.diff) && data.diff.length) {
      const diffLines = data.diff
        .map((item) => {
          if (!item || typeof item !== 'object') return ''
          const line = item as Record<string, unknown>
          const prefix = line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '
          return `${prefix}${String(line.text ?? '')}`
        })
        .filter(Boolean)
      if (diffLines.length) parts.push(`\n改动：\n${codeFence(diffLines.join('\n'), 'diff')}`)
    }
  }
  return parts.join('\n\n')
}

function formatUserMessage(message: AiChatMessageDto) {
  const parts: string[] = []
  const skill = extractSkill(message.blocks)
  if (skill) {
    parts.push(`- 使用技能：${skill.name}${skill.slash ? `（/${skill.slash}）` : ''}`)
  }
  const references = extractReferences(message.blocks)
  if (references.length) {
    parts.push(references.map(referenceText).join('\n'))
  }
  const content = message.content.trim()
  if (content) parts.push(content)
  if (message.images?.length) {
    const images = message.images.map((image) => {
      const url = image.url?.startsWith('http')
        ? image.url
        : `${window.location.origin}${image.url ?? ''}`
      return `![图片](${url})`
    })
    parts.push(images.join('\n'))
  }
  return parts.join('\n\n') || '（无文本内容）'
}

/** 把一次会话详情导出成 Markdown 文本。 */
export function buildSessionMarkdown(detail: AiChatSessionDetail): string {
  const title = detail.title || '未命名对话'
  const lines: string[] = [
    `# ${title}`,
    '',
    `- 导出时间：${formatTime(new Date().toISOString())}`,
    `- 创建时间：${formatTime(detail.created_at)}`,
    `- 最后更新：${formatTime(detail.updated_at)}`,
    `- 模型：${detail.model_id || '默认模型'}`,
    `- 模式：${detail.mode === 'chat' ? 'Chat' : 'Agent'}`,
    '',
    '---',
  ]

  for (const message of detail.messages) {
    lines.push('')
    if (message.role === 'user') {
      lines.push('## 用户', '', formatUserMessage(message))
      continue
    }
    const content = formatAssistantBlocks(message.blocks) || message.content.trim()
    lines.push('## 助手', '', content || '（无内容）')
    if (message.error) lines.push('', `> 错误：${message.error}`)
  }
  lines.push('')
  return lines.join('\n')
}

/** 生成适合作为文件名的会话标题。 */
export function sessionExportFileName(title: string) {
  const name = (title || '未命名对话')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return `${name || '未命名对话'}.md`
}
