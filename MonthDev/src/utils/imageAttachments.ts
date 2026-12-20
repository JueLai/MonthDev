/** 对话输入框的图片附件：读取、压缩，以及粘贴/拖拽/文件选择的事件处理。 */

import { ref } from 'vue'
import { useToastStore } from '../stores/toast'

const MAX_IMAGES = 6
const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_IMAGE_SIDE = 1600

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片解析失败'))
    image.src = src
  })
}

/** 读取图片并压缩到适合模型请求的大小，避免 base64 过大。 */
async function prepareImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('仅支持图片文件')
  if (file.size > MAX_IMAGE_BYTES) throw new Error('单张图片不能超过 20MB')
  const dataUrl = await readFileAsDataUrl(file)
  if (file.type === 'image/gif') return dataUrl

  const image = await loadImageElement(dataUrl)
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.width, image.height))
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) return dataUrl

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.width * scale))
  canvas.height = Math.max(1, Math.round(image.height * scale))
  const context = canvas.getContext('2d')
  if (!context) return dataUrl
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

export function useImageAttachments() {
  const toast = useToastStore()
  const attachments = ref<string[]>([])
  const dragging = ref(false)

  async function addFiles(files: File[]) {
    const images = files.filter((file) => file.type.startsWith('image/'))
    if (!images.length) return
    const remain = MAX_IMAGES - attachments.value.length
    if (remain <= 0) {
      toast.error(`最多添加 ${MAX_IMAGES} 张图片`)
      return
    }
    for (const file of images.slice(0, remain)) {
      try {
        const url = await prepareImage(file)
        if (attachments.value.length >= MAX_IMAGES) break
        attachments.value = [...attachments.value, url]
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '图片处理失败')
      }
    }
  }

  function handleFileChange(event: Event) {
    const input = event.target as HTMLInputElement
    const files = Array.from(input.files ?? [])
    input.value = ''
    void addFiles(files)
  }

  function removeAttachment(index: number) {
    attachments.value = attachments.value.filter((_, itemIndex) => itemIndex !== index)
  }

  function handlePaste(event: ClipboardEvent) {
    const files = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
    if (!files.length) return
    event.preventDefault()
    void addFiles(files)
  }

  function handleDragOver(event: DragEvent) {
    event.preventDefault()
    dragging.value = true
  }

  function handleDragLeave(event: DragEvent) {
    const current = event.currentTarget as HTMLElement | null
    const next = event.relatedTarget as Node | null
    if (current && next && current.contains(next)) return
    dragging.value = false
  }

  function handleDrop(event: DragEvent) {
    dragging.value = false
    void addFiles(Array.from(event.dataTransfer?.files ?? []))
  }

  return {
    attachments,
    dragging,
    addFiles,
    handleFileChange,
    removeAttachment,
    handlePaste,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  }
}
