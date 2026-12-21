import { ref } from 'vue'

export interface MermaidViewerPayload {
  /** 已经渲染好的 mermaid SVG 源码 */
  svg: string
  /** 原始图表源码 */
  source: string
}

/** 全局唯一的图表放大视窗状态，null 表示关闭 */
export const mermaidViewer = ref<MermaidViewerPayload | null>(null)

export function openMermaidViewer(payload: MermaidViewerPayload) {
  mermaidViewer.value = payload
}

export function closeMermaidViewer() {
  mermaidViewer.value = null
}
