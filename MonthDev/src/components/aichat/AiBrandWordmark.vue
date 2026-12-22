<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isDark } from '../../utils/theme'

const WORD = 'MonthDev'

const props = withDefaults(
  defineProps<{
    /** 强制字色（#rgb / #rrggbb）：盖过主题的 --text，浅色字在深色底上更醒目 */
    ink?: string
    /** 动画速度倍率：1 为原速，数值越大越慢 */
    speed?: number
    /** 字号上限（px）：默认 128；加大后像素字可以随容器一起变大 */
    maxFontSize?: number
  }>(),
  { ink: '', speed: 1, maxFontSize: 128 },
)

interface PixelCell {
  x: number
  y: number
  seed: number
  ox: number
  oy: number
  alpha: number
}

const canvas = ref<HTMLCanvasElement | null>(null)
const pixelHeight = ref(84)

let ctx: CanvasRenderingContext2D | null = null
let canvasWidth = 0
let canvasHeight = 0
let cellSize = 6
let dpr = 1
let cells: PixelCell[] = []
let raf = 0
let phase: 'idle' | 'run' | 'settle' = 'idle'
let runStart = 0
let lastFrame = 0
let observer: ResizeObserver | null = null
let disposed = false
let autoRunPending = true
let autoRunTimer = 0
let textRgb: [number, number, number] = [15, 17, 21]
let accentRgb: [number, number, number] = [37, 99, 235]
let purpleRgb: [number, number, number] = [130, 80, 223]

function rand(seed: number, n: number) {
  const x = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453
  return x - Math.floor(x)
}

function parseColor(value: string, fallback: [number, number, number]): [number, number, number] {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())
  if (!match) return fallback
  let raw = match[1]
  if (raw.length === 3) {
    raw = raw
      .split('')
      .map((char) => char + char)
      .join('')
  }
  return [
    parseInt(raw.slice(0, 2), 16),
    parseInt(raw.slice(2, 4), 16),
    parseInt(raw.slice(4, 6), 16),
  ]
}

function mixColor(
  from: [number, number, number],
  to: [number, number, number],
  amount: number,
) {
  const t = Math.min(1, Math.max(0, amount))
  const r = Math.round(from[0] + (to[0] - from[0]) * t)
  const g = Math.round(from[1] + (to[1] - from[1]) * t)
  const b = Math.round(from[2] + (to[2] - from[2]) * t)
  return `rgb(${r}, ${g}, ${b})`
}

function readPalette() {
  const styles = getComputedStyle(document.documentElement)
  textRgb = parseColor(styles.getPropertyValue('--text'), textRgb)
  accentRgb = parseColor(styles.getPropertyValue('--accent'), accentRgb)
  purpleRgb = parseColor(styles.getPropertyValue('--cat-purple'), purpleRgb)
  if (props.ink) textRgb = parseColor(props.ink, textRgb)
}

/** 把文字栅格化成方块像素，首次出现自动播放一次，悬停时像素会逐列溶解、下落后重新聚合 */
function rebuild() {
  const el = canvas.value
  if (!el || disposed) return
  const width = Math.round(el.getBoundingClientRect().width)
  if (width <= 0) return

  dpr = Math.min(window.devicePixelRatio || 1, 2)
  const measure = document.createElement('canvas').getContext('2d')
  if (!measure) return
  measure.font = '700 100px Syne, "Inter", sans-serif'
  const baseWidth = measure.measureText(WORD).width || 1
  const rawSize = Math.min(props.maxFontSize, Math.max(40, (width * 0.92 * 100) / baseWidth))
  const fontSize = Math.round(rawSize * (2 / 3))

  canvasWidth = width
  canvasHeight = Math.round(fontSize * 1.24)
  cellSize = Math.max(3, Math.round(fontSize / 12))
  pixelHeight.value = canvasHeight

  el.width = Math.round(width * dpr)
  el.height = Math.round(canvasHeight * dpr)
  ctx = el.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  readPalette()

  const off = document.createElement('canvas')
  off.width = width
  off.height = canvasHeight
  const octx = off.getContext('2d')
  if (!octx) return
  octx.font = `700 ${fontSize}px Syne, "Inter", sans-serif`
  octx.textAlign = 'center'
  octx.textBaseline = 'middle'
  octx.fillStyle = '#fff'
  octx.fillText(WORD, width / 2, canvasHeight / 2 + fontSize * 0.04)
  const image = octx.getImageData(0, 0, width, canvasHeight).data

  cells = []
  const cols = Math.ceil(width / cellSize)
  const rows = Math.ceil(canvasHeight / cellSize)
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cx = Math.min(width - 1, col * cellSize + Math.floor(cellSize / 2))
      const cy = Math.min(canvasHeight - 1, row * cellSize + Math.floor(cellSize / 2))
      const alpha = image[(cy * width + cx) * 4 + 3]
      if (alpha > 70) {
        cells.push({
          x: col * cellSize,
          y: row * cellSize,
          seed: rand(col * 131 + row * 17, 0) * 1000,
          ox: 0,
          oy: 0,
          alpha: 1,
        })
      }
    }
  }

  drawFrame(performance.now(), true)
  if (autoRunPending) scheduleAutoRun()
}

const DISSOLVE_MS = 460
const HIDDEN_MS = 160
const REGATHER_MS = 560
const DELAY_MS = 680
const RUN_MS = DELAY_MS + DISSOLVE_MS + HIDDEN_MS + REGATHER_MS + 60
const AUTO_RUN_DELAY = 80

/** 当前速度倍率：1 为原速 */
function speedScale(): number {
  const value = Number(props.speed)
  return Number.isFinite(value) && value > 0 ? value : 1
}

function easeOutCubic(t: number) {
  const p = 1 - t
  return 1 - p * p * p
}

function drawFrame(now: number, snap = false) {
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, canvasWidth, canvasHeight)

  if (snap) phase = 'idle'
  const delta = lastFrame ? Math.min(48, Math.max(0, now - lastFrame)) : 16
  lastFrame = now
  const elapsed = now - runStart
  // 速度倍率：所有阶段时长与延迟同比例拉长，动画整体变慢
  const scale = speedScale()
  const dissolveMs = DISSOLVE_MS * scale
  const hiddenMs = HIDDEN_MS * scale
  const regatherMs = REGATHER_MS * scale
  const runMs = RUN_MS * scale

  if (phase === 'run' && elapsed >= runMs) phase = 'idle'

  for (const cell of cells) {
    let x = 0
    let y = 0
    let alpha = 1
    let tint = 0

    if (phase === 'run') {
      const delay = ((cell.x / canvasWidth) * 420 + rand(cell.seed, 1) * 260) * scale
      const local = elapsed - delay

      if (local >= 0 && local < dissolveMs) {
        // 溶解：重力加速下落并平滑渐隐，同时染上品牌强调色
        const p = local / dissolveMs
        const gravity = p * p
        x = (rand(cell.seed, 2) - 0.5) * 16 * gravity
        y = 26 * gravity
        alpha = 1 - gravity
        tint = p * 0.8
      } else if (local >= dissolveMs && local < dissolveMs + hiddenMs) {
        x = (rand(cell.seed, 2) - 0.5) * 16
        y = 26
        alpha = 0
        tint = 0.8
      } else if (local >= dissolveMs + hiddenMs && local < dissolveMs + hiddenMs + regatherMs) {
        // 聚合：像素从上方缓缓落回原位并恢复文字颜色
        const p = (local - dissolveMs - hiddenMs) / regatherMs
        const e = easeOutCubic(p)
        x = (rand(cell.seed, 3) - 0.5) * 18 * (1 - e)
        y = -(8 + rand(cell.seed, 4) * 18) * (1 - e)
        alpha = e
        tint = (1 - e) * 0.8
      }
      cell.ox = x
      cell.oy = y
      cell.alpha = alpha
    } else if (phase === 'settle') {
      const ease = 1 - Math.exp(-delta / 90)
      cell.ox += (0 - cell.ox) * ease
      cell.oy += (0 - cell.oy) * ease
      cell.alpha += (1 - cell.alpha) * ease
      x = cell.ox
      y = cell.oy
      alpha = cell.alpha
      tint = Math.max(0, 1 - cell.alpha) * 0.5
    } else {
      cell.ox = 0
      cell.oy = 0
      cell.alpha = 1
    }

    if (alpha <= 0.01) continue
    const accent = rand(cell.seed, 5) > 0.5 ? accentRgb : purpleRgb
    ctx.globalAlpha = alpha
    ctx.fillStyle = mixColor(textRgb, accent, tint)
    ctx.fillRect(Math.round(cell.x + x), Math.round(cell.y + y), cellSize, cellSize)
  }
  ctx.globalAlpha = 1

  if (phase === 'settle') {
    const settled = cells.every(
      (cell) => Math.abs(cell.ox) < 0.2 && Math.abs(cell.oy) < 0.2 && cell.alpha > 0.995,
    )
    if (settled) {
      phase = 'idle'
      for (const cell of cells) {
        cell.ox = 0
        cell.oy = 0
        cell.alpha = 1
      }
    }
  }
}

function tick(now: number) {
  raf = 0
  drawFrame(now)
  if (phase !== 'idle') raf = requestAnimationFrame(tick)
}

function startLoop() {
  if (!raf) raf = requestAnimationFrame(tick)
}

function runAnimation() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  phase = 'run'
  runStart = performance.now()
  lastFrame = 0
  startLoop()
}

/** 首次出现时等尺寸稳定（宽度过渡、字体加载完成）后再自动播放一次 */
function scheduleAutoRun() {
  window.clearTimeout(autoRunTimer)
  autoRunTimer = window.setTimeout(() => {
    autoRunTimer = 0
    if (disposed || !autoRunPending) return
    autoRunPending = false
    runAnimation()
  }, AUTO_RUN_DELAY)
}

function onLeave() {
  if (phase === 'run') phase = 'settle'
  if (phase === 'settle') startLoop()
}

/** 供父组件调用：重新播放一次像素溶解/聚合动画（切到新对话空态时使用） */
function play() {
  if (disposed) return
  autoRunPending = true
  if (canvasWidth <= 0 || cells.length === 0) {
    rebuild()
    return
  }
  scheduleAutoRun()
}

defineExpose({ play })

watch(isDark, () => {
  rebuild()
})

watch(
  () => [props.ink, props.speed, props.maxFontSize],
  () => rebuild(),
)

onMounted(async () => {
  rebuild()
  if (canvas.value) {
    observer = new ResizeObserver(() => {
      const width = Math.round(canvas.value?.getBoundingClientRect().width ?? 0)
      if (width > 0 && width !== canvasWidth) rebuild()
    })
    observer.observe(canvas.value)
  }
  try {
    await document.fonts.load('700 64px Syne')
    if (!disposed) rebuild()
  } catch {
    // 字体加载失败时使用回退字体渲染
  }
})

onBeforeUnmount(() => {
  disposed = true
  window.clearTimeout(autoRunTimer)
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <div class="ai-brand" role="img" aria-label="MonthDev">
    <canvas
      ref="canvas"
      class="ai-brand__canvas"
      :style="{ height: `${pixelHeight}px` }"
      aria-hidden="true"
      @pointerenter="runAnimation"
      @pointerleave="onLeave"
    />
  </div>
</template>

<style scoped>
.ai-brand {
  display: block;
  width: 100%;
}

.ai-brand__canvas {
  display: block;
  width: 100%;
  cursor: default;
}
</style>
