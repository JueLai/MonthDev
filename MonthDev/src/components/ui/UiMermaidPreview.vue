<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Maximize2, Minus, Plus, X } from 'lucide-vue-next'
import { closeMermaidViewer, mermaidViewer } from '../../utils/mermaidViewer'

const MIN_SCALE = 0.2
const MAX_SCALE = 8
/** 小图一打开最多放大到 2 倍，避免初始就过大 */
const MAX_INITIAL_SCALE = 2
/** 卡片留白，需与样式里 .ui-mermaid-preview__diagram 的 padding 一致 */
const PADDING = 24
const STEP = 1.25

const canvas = ref<HTMLElement | null>(null)
const host = ref<HTMLElement | null>(null)
const scale = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)
const panning = ref(false)
const box = ref({ width: 0, height: 0 })

const percent = computed(() => `${Math.round(scale.value * 100)}%`)
const stageStyle = computed(() => ({
  transform: `translate(${offsetX.value}px, ${offsetY.value}px) scale(${scale.value})`,
}))

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

/** 把渲染好的 SVG 放进卡片，按 viewBox 定成固定尺寸，缩放交给 transform */
function mountDiagram(svg: string) {
  const target = host.value
  if (!target) return
  target.innerHTML = svg
  const element = target.querySelector('svg')
  if (!element) return
  const viewBox = element.viewBox?.baseVal
  const width = Math.round(viewBox?.width || element.getBoundingClientRect().width)
  const height = Math.round(viewBox?.height || element.getBoundingClientRect().height)
  if (!width || !height) return
  element.setAttribute('width', String(width))
  element.setAttribute('height', String(height))
  element.style.maxWidth = 'none'
  box.value = { width: width + PADDING * 2, height: height + PADDING * 2 }
}

function fitScale() {
  const element = canvas.value
  const { width, height } = box.value
  if (!element || !width || !height) return 1
  const rect = element.getBoundingClientRect()
  return clamp(
    Math.min((rect.width - 32) / width, (rect.height - 32) / height),
    MIN_SCALE,
    MAX_SCALE,
  )
}

function resetView() {
  offsetX.value = 0
  offsetY.value = 0
  scale.value = Math.min(fitScale(), MAX_INITIAL_SCALE)
}

/** 以指针位置为中心缩放：指针坐标是相对画布中心的偏移量 */
function zoomAt(next: number, pointerX = 0, pointerY = 0) {
  const previous = scale.value
  const target = clamp(next, MIN_SCALE, MAX_SCALE)
  if (target === previous) return
  const ratio = target / previous
  offsetX.value = pointerX - ratio * (pointerX - offsetX.value)
  offsetY.value = pointerY - ratio * (pointerY - offsetY.value)
  scale.value = target
}

function zoomBy(factor: number) {
  zoomAt(scale.value * factor)
}

function onWheel(event: WheelEvent) {
  const element = canvas.value
  if (!element) return
  const rect = element.getBoundingClientRect()
  zoomAt(
    scale.value * Math.exp(-event.deltaY * 0.0015),
    event.clientX - rect.left - rect.width / 2,
    event.clientY - rect.top - rect.height / 2,
  )
}

let drag: { id: number; x: number; y: number; ox: number; oy: number } | null = null

function startPan(event: PointerEvent) {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  const element = canvas.value
  if (!element) return
  drag = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    ox: offsetX.value,
    oy: offsetY.value,
  }
  panning.value = true
  element.setPointerCapture(event.pointerId)
}

function movePan(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  offsetX.value = drag.ox + (event.clientX - drag.x)
  offsetY.value = drag.oy + (event.clientY - drag.y)
}

function endPan(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  drag = null
  panning.value = false
  try {
    canvas.value?.releasePointerCapture(event.pointerId)
  } catch {
    // 指针已释放时忽略
  }
}

/** 点击遮罩空白处关闭 */
function onMaskClick(event: MouseEvent) {
  if (event.target === event.currentTarget) closeMermaidViewer()
}

function handleKeydown(event: KeyboardEvent) {
  if (!mermaidViewer.value || event.key !== 'Escape') return
  event.stopPropagation()
  closeMermaidViewer()
}

watch(mermaidViewer, async (payload) => {
  if (!payload) return
  await nextTick()
  mountDiagram(payload.svg)
  resetView()
})

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="mermaidViewer"
      class="ui-mermaid-preview"
      role="dialog"
      aria-modal="true"
      aria-label="图表预览"
      @click="onMaskClick"
    >
      <header class="ui-mermaid-preview__bar">
        <span class="ui-mermaid-preview__title">图表预览</span>
        <div class="ui-mermaid-preview__tools">
          <button
            type="button"
            class="ui-mermaid-preview__btn"
            title="缩小"
            aria-label="缩小"
            @click="zoomBy(1 / STEP)"
          >
            <Minus :size="14" />
          </button>
          <span class="ui-mermaid-preview__scale">{{ percent }}</span>
          <button
            type="button"
            class="ui-mermaid-preview__btn"
            title="放大"
            aria-label="放大"
            @click="zoomBy(STEP)"
          >
            <Plus :size="14" />
          </button>
          <button
            type="button"
            class="ui-mermaid-preview__btn"
            title="适应窗口"
            aria-label="适应窗口"
            @click="resetView"
          >
            <Maximize2 :size="14" />
          </button>
          <button
            type="button"
            class="ui-mermaid-preview__btn"
            title="关闭（Esc）"
            aria-label="关闭预览"
            @click="closeMermaidViewer()"
          >
            <X :size="14" />
          </button>
        </div>
      </header>

      <div
        ref="canvas"
        class="ui-mermaid-preview__canvas"
        :class="{ 'is-panning': panning }"
        title="滚轮缩放 · 拖拽平移 · 双击适应窗口"
        @pointerdown="startPan"
        @pointermove="movePan"
        @pointerup="endPan"
        @pointercancel="endPan"
        @wheel.prevent="onWheel"
        @dblclick="resetView"
      >
        <div class="ui-mermaid-preview__stage" :style="stageStyle">
          <div ref="host" class="ui-mermaid-preview__diagram" />
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ui-mermaid-preview {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  flex-direction: column;
  background: rgba(0, 0, 0, 0.8);
  -webkit-backdrop-filter: blur(2px);
  backdrop-filter: blur(2px);
}

.ui-mermaid-preview__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  color: #f2f4f7;
  font-size: 13px;
}

.ui-mermaid-preview__title {
  opacity: 0.72;
}

.ui-mermaid-preview__tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ui-mermaid-preview__scale {
  min-width: 46px;
  text-align: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}

.ui-mermaid-preview__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid rgba(242, 244, 247, 0.18);
  border-radius: 6px;
  background: rgba(242, 244, 247, 0.08);
  color: inherit;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.ui-mermaid-preview__btn:hover {
  background: rgba(242, 244, 247, 0.2);
}

.ui-mermaid-preview__btn:focus-visible {
  outline: 2px solid #8ab4ff;
  outline-offset: 1px;
}

.ui-mermaid-preview__canvas {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.ui-mermaid-preview__canvas.is-panning {
  cursor: grabbing;
}

.ui-mermaid-preview__stage {
  transform-origin: center center;
}

.ui-mermaid-preview__diagram {
  display: block;
  padding: 24px;
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
}

.ui-mermaid-preview__diagram :deep(svg) {
  display: block;
}
</style>
