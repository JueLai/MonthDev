import { ref, type Ref } from 'vue'

export interface TreeFileDrop {
  /** 是否正有外部文件悬停在树上 */
  active: Ref<boolean>
  /** 当前悬停的目标目录相对路径（空字符串为项目根），未悬停时为 null */
  targetDir: Ref<string | null>
  onDragEnter(event: DragEvent): void
  onDragOver(event: DragEvent): void
  onDragLeave(event: DragEvent): void
  onDrop(event: DragEvent): void
}

/** 目录行（及其展开后的子项）用这个属性标记可接收拖入的目录 */
export const DROP_DIR_ATTR = 'data-drop-dir'

/**
 * 文件树接收系统文件拖入：只在拖拽内容包含文件时接管事件，
 * 目标目录取触发元素向上最近的 [data-drop-dir]，没命中就落到项目根目录。
 */
export function useTreeFileDrop(onDropFiles: (files: File[], dir: string) => void): TreeFileDrop {
  const active = ref(false)
  const targetDir = ref<string | null>(null)
  /** 悬停计数：拖过子元素会连续触发 enter/leave，用计数判断是否真的离开容器 */
  let depth = 0

  function isFileDrag(event: DragEvent): boolean {
    const types = event.dataTransfer?.types
    return Boolean(types && Array.from(types).includes('Files'))
  }

  function resolveDir(event: DragEvent): string {
    const node = event.target as HTMLElement | null
    return node?.closest<HTMLElement>(`[${DROP_DIR_ATTR}]`)?.dataset.dropDir ?? ''
  }

  function reset(): void {
    depth = 0
    active.value = false
    targetDir.value = null
  }

  function onDragEnter(event: DragEvent): void {
    if (!isFileDrag(event)) return
    event.preventDefault()
    depth += 1
    active.value = true
    targetDir.value = resolveDir(event)
  }

  function onDragOver(event: DragEvent): void {
    if (!isFileDrag(event)) return
    // 必须阻止默认行为，否则浏览器不允许放置并会用文件直接替换当前页面
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    targetDir.value = resolveDir(event)
  }

  function onDragLeave(event: DragEvent): void {
    if (!isFileDrag(event)) return
    depth = Math.max(0, depth - 1)
    if (depth === 0) reset()
  }

  function onDrop(event: DragEvent): void {
    if (!isFileDrag(event)) return
    event.preventDefault()
    const dir = resolveDir(event)
    const files = Array.from(event.dataTransfer?.files ?? [])
    reset()
    if (files.length) onDropFiles(files, dir)
  }

  return { active, targetDir, onDragEnter, onDragOver, onDragLeave, onDrop }
}
