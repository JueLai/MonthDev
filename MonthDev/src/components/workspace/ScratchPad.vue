<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NotebookPen, X } from 'lucide-vue-next'

const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ (e: 'close'): void }>()

/** 记事本正文按项目保存，位置与大小全局共用 */
const TEXT_KEY_PREFIX = 'monthdev.scratchpad.text.'
const GEOMETRY_KEY = 'monthdev.scratchpad.geometry'

const MIN_WIDTH = 220
const MIN_HEIGHT = 140
/** 拖拽时标题栏至少留在视口内的尺寸，避免整块拖出屏幕后找不回来 */
const KEEP_X = 96
const KEEP_Y = 40

interface Geometry {
  x: number
  y: number
  w: number
  h: number
}

function clampGeometry(next: Geometry): Geometry {
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  return {
    w: Math.min(Math.max(MIN_WIDTH, Math.round(next.w)), Math.max(MIN_WIDTH, viewportWidth - 16)),
    h: Math.min(Math.max(MIN_HEIGHT, Math.round(next.h)), Math.max(MIN_HEIGHT, viewportHeight - 16)),
    x: Math.min(Math.max(0, Math.round(next.x)), Math.max(0, viewportWidth - KEEP_X)),
    y: Math.min(Math.max(0, Math.round(next.y)), Math.max(0, viewportHeight - KEEP_Y)),
  }
}

function readText(projectId: string) {
  try {
    return localStorage.getItem(TEXT_KEY_PREFIX + projectId) ?? ''
  } catch {
    // 本地存储不可用时当作空记事本
    return ''
  }
}

function readGeometry(): Geometry {
  try {
    const raw = localStorage.getItem(GEOMETRY_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Geometry>
      if (
        Number.isFinite(parsed.x) &&
        Number.isFinite(parsed.y) &&
        Number.isFinite(parsed.w) &&
        Number.isFinite(parsed.h)
      ) {
        return clampGeometry(parsed as Geometry)
      }
    }
  } catch {
    // 本地存储不可用或内容损坏时使用默认位置
  }
  return clampGeometry({
    x: (window.innerWidth - 340) / 2,
    y: 96,
    w: 340,
    h: 260,
  })
}

const geometry = ref<Geometry>(readGeometry())
const text = ref(readText(props.projectId))
const area = ref<HTMLTextAreaElement | null>(null)
const dragging = ref(false)
const resizing = ref(false)

watch(
  () => props.projectId,
  (projectId) => {
    text.value = readText(projectId)
  },
)

watch(text, (value) => {
  try {
    localStorage.setItem(TEXT_KEY_PREFIX + props.projectId, value)
  } catch {
    // 本地存储不可用时忽略
  }
})

function persistGeometry() {
  try {
    localStorage.setItem(GEOMETRY_KEY, JSON.stringify(geometry.value))
  } catch {
    // 本地存储不可用时忽略
  }
}

/** 拖拽或缩放过程中的全局监听清理函数，组件卸载时需要调用 */
let stopPointer: (() => void) | null = null

function trackPointer(
  event: PointerEvent,
  onMove: (moveEvent: PointerEvent) => void,
  onEnd: () => void,
) {
  event.preventDefault()
  stopPointer?.()

  function handleMove(moveEvent: PointerEvent) {
    onMove(moveEvent)
  }

  function stop() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stop)
    onEnd()
    stopPointer = null
  }

  stopPointer = stop
  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stop)
}

function startDrag(event: PointerEvent) {
  if (event.button !== 0) return
  const origin = { ...geometry.value }
  const startX = event.clientX
  const startY = event.clientY
  dragging.value = true
  trackPointer(
    event,
    (moveEvent) => {
      geometry.value = clampGeometry({
        ...origin,
        x: origin.x + moveEvent.clientX - startX,
        y: origin.y + moveEvent.clientY - startY,
      })
    },
    () => {
      dragging.value = false
      persistGeometry()
    },
  )
}

/** right 调宽，bottom 调高，corner 同时调整宽高 */
type ResizeEdge = 'right' | 'bottom' | 'corner'

function startResize(edge: ResizeEdge, event: PointerEvent) {
  if (event.button !== 0) return
  const origin = { ...geometry.value }
  const startX = event.clientX
  const startY = event.clientY
  resizing.value = true
  trackPointer(
    event,
    (moveEvent) => {
      geometry.value = clampGeometry({
        ...origin,
        w: edge === 'bottom' ? origin.w : origin.w + moveEvent.clientX - startX,
        h: edge === 'right' ? origin.h : origin.h + moveEvent.clientY - startY,
      })
    },
    () => {
      resizing.value = false
      persistGeometry()
    },
  )
}

function handleViewportResize() {
  geometry.value = clampGeometry(geometry.value)
}

onMounted(async () => {
  window.addEventListener('resize', handleViewportResize)
  await nextTick()
  const element = area.value
  if (!element) return
  element.focus()
  element.setSelectionRange(element.value.length, element.value.length)
})

onBeforeUnmount(() => {
  stopPointer?.()
  window.removeEventListener('resize', handleViewportResize)
})
</script>

<template>
  <Teleport to="body">
    <section
      class="scratchpad"
      :class="{ 'is-dragging': dragging || resizing }"
      :style="{
        left: `${geometry.x}px`,
        top: `${geometry.y}px`,
        width: `${geometry.w}px`,
        height: `${geometry.h}px`,
      }"
      role="dialog"
      aria-label="临时记事本"
    >
      <header class="scratchpad__bar" title="拖动移动记事本" @pointerdown="startDrag">
        <span class="scratchpad__title">
          <NotebookPen :size="13" />
          记事本
        </span>
        <button
          type="button"
          class="scratchpad__icon"
          title="关闭记事本"
          @pointerdown.stop
          @click="emit('close')"
        >
          <X :size="13" />
        </button>
      </header>
      <textarea
        ref="area"
        v-model="text"
        class="scratchpad__area"
        placeholder="随手记点什么…"
        spellcheck="false"
      />
      <div
        class="scratchpad__edge is-right"
        aria-hidden="true"
        @pointerdown="startResize('right', $event)"
      />
      <div
        class="scratchpad__edge is-bottom"
        aria-hidden="true"
        @pointerdown="startResize('bottom', $event)"
      />
      <div
        class="scratchpad__corner"
        title="拖动调整宽高"
        aria-hidden="true"
        @pointerdown="startResize('corner', $event)"
      />
    </section>
  </Teleport>
</template>

<style scoped>
.scratchpad {
  position: fixed;
  z-index: 280;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
}

.scratchpad.is-dragging {
  user-select: none;
}

.scratchpad__bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 4px 0 8px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
  cursor: move;
  touch-action: none;
}

.scratchpad__title {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.scratchpad__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.scratchpad__icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.scratchpad__area {
  flex: 1;
  min-height: 0;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.7;
  resize: none;
}

.scratchpad__area:focus {
  outline: none;
}

.scratchpad__area::placeholder {
  color: var(--text-subtle);
}

.scratchpad__edge {
  position: absolute;
  touch-action: none;
}

.scratchpad__edge.is-right {
  top: 0;
  right: 0;
  bottom: 12px;
  width: 6px;
  cursor: ew-resize;
}

.scratchpad__edge.is-bottom {
  right: 12px;
  bottom: 0;
  left: 0;
  height: 6px;
  cursor: ns-resize;
}

.scratchpad__corner {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 12px;
  height: 12px;
  cursor: nwse-resize;
  touch-action: none;
}

.scratchpad__corner::after {
  content: '';
  position: absolute;
  right: 3px;
  bottom: 3px;
  width: 5px;
  height: 5px;
  border-right: 1px solid var(--text-subtle);
  border-bottom: 1px solid var(--text-subtle);
}

@media (prefers-reduced-motion: reduce) {
  .scratchpad__icon {
    transition: none;
  }
}
</style>
