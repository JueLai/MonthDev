/** 写文本到剪贴板；非安全上下文 / 无权限时退回 execCommand('copy') */
export async function writeClipboard(text: string): Promise<void> {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    // 非安全上下文 / 无权限：退回 execCommand
  }
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  document.execCommand('copy')
  area.remove()
}
