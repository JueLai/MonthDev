import { computed, onBeforeUnmount, ref, watch } from 'vue'

export interface ImageZoomOptions {
  /** 最小缩放倍数 */
  minScale?: number
  /** 最大缩放倍数 */
  maxScale?: number
  /** 适应窗口时最多放大到的倍数，默认 1（小图不放大） */
  maxFitScale?: number
  /** 适应窗口时四周留白（像素） */
  padding?: number
  /** 按钮单步缩放倍数 */
  step?: number
}

/**
 * 图片缩放/平移状态：滚轮以指针为中心缩放、拖拽平移、适应窗口。
 * 画布元素需 flex 居中，舞台元素套用 stageStyle（translate + scale）。
 */
export function useImageZoom(options: ImageZoomOptions = {}) {
  const MIN_SCALE = options.minScale ?? 0.02
  const MAX_SCALE = options.maxScale ?? 8
  const MAX_FIT_SCALE = options.maxFitScale ?? 1
  const PADDING = options.padding ?? 32
  const STEP = options.step ?? 1.25
  /** 指针移动超过该像素才算拖拽平移，避免点击/双击被吞掉 */
  const DRAG_THRESHOLD = 3

  const canvas = ref<HTMLElement | null>(null)
  /** 图片原始尺寸，加载完成前为 0，此时不做适应窗口计算 */
  const natural = ref({ width: 0, height: 0 })
  const scale = ref(1)
  const offsetX = ref(0)
  const offsetY = ref(0)
  const panning = ref(false)
  /** 刚刚发生过拖拽平移：用于区分点击与拖拽 */
  const dragged = ref(false)
  /** 是否处于“适应窗口”状态：容器尺寸变化时跟随重新适应 */
  const fitted = ref(true)

  const percent = computed(() => `${Math.round(scale.value * 100)}%`)
  const stageStyle = computed(() => ({
    transform: `translate(${offsetX.value}px, ${offsetY.value}px) scale(${scale.value})`,
  }))

  /** 模板里用 :ref="setCanvas" 绑定画布元素 */
  function setCanvas(element: unknown) {
    canvas.value = (element as HTMLElement | null) ?? null
  }

  function clamp(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value))
  }

  function fitScale() {
    const element = canvas.value
    const { width, height } = natural.value
    if (!element || !width || !height) return 1
    const rect = element.getBoundingClientRect()
    return clamp(
      Math.min((rect.width - PADDING) / width, (rect.height - PADDING) / height, MAX_FIT_SCALE),
      MIN_SCALE,
      MAX_SCALE,
    )
  }

  function resetView() {
    offsetX.value = 0
    offsetY.value = 0
    scale.value = fitScale()
    fitted.value = true
  }

  /** 图片加载完成：记录原始尺寸并按适应窗口显示 */
  function handleImageLoad(event: Event) {
    const image = event.target as HTMLImageElement | null
    if (!image) return
    natural.value = { width: image.naturalWidth, height: image.naturalHeight }
    resetView()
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
    fitted.value = false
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

  let drag: { id: number; x: number; y: number; ox: number; oy: number; captured: boolean } | null =
    null

  function startPan(event: PointerEvent) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (!canvas.value) return
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      ox: offsetX.value,
      oy: offsetY.value,
      captured: false,
    }
    panning.value = true
    dragged.value = false
  }

  function movePan(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!drag.captured) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
      // 超过阈值才捕获指针，保证纯点击时 click 仍落在图片上
      drag.captured = true
      try {
        canvas.value?.setPointerCapture(drag.id)
      } catch {
        // 指针已释放时忽略
      }
    }
    dragged.value = true
    offsetX.value = drag.ox + dx
    offsetY.value = drag.oy + dy
    fitted.value = false
  }

  function endPan(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return
    const target = drag
    drag = null
    panning.value = false
    if (!target.captured) return
    try {
      canvas.value?.releasePointerCapture(event.pointerId)
    } catch {
      // 指针已释放时忽略
    }
  }

  // 容器尺寸变化时，仍处于“适应窗口”状态就重新适应
  let observer: ResizeObserver | null = null
  watch(canvas, (element) => {
    observer?.disconnect()
    observer = null
    if (!element || typeof ResizeObserver === 'undefined') return
    observer = new ResizeObserver(() => {
      if (fitted.value) resetView()
    })
    observer.observe(element)
  })

  onBeforeUnmount(() => {
    observer?.disconnect()
    observer = null
  })

  return {
    STEP,
    canvas,
    setCanvas,
    scale,
    offsetX,
    offsetY,
    panning,
    dragged,
    fitted,
    percent,
    stageStyle,
    fitScale,
    resetView,
    handleImageLoad,
    zoomAt,
    zoomBy,
    onWheel,
    startPan,
    movePan,
    endPan,
  }
}
