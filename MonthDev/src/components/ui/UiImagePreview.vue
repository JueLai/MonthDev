<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { useImageZoom } from '../../utils/imageZoom'

const props = withDefaults(
  defineProps<{
    visible: boolean
    src: string
    alt?: string
  }>(),
  { alt: '' },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
}>()

const zoom = useImageZoom()
const {
  setCanvas,
  panning,
  dragged,
  fitted,
  stageStyle,
  handleImageLoad,
  onWheel,
  startPan,
  movePan,
  endPan,
  resetView,
  zoomAt,
} = zoom

function close() {
  emit('update:visible', false)
}

/** 点击图片在“适应窗口”与“原始尺寸”间切换 */
function toggleActual() {
  if (dragged.value) return
  if (fitted.value) zoomAt(1)
  else resetView()
}

/** 点击空白处关闭（拖拽平移后不关闭） */
function onCanvasClick(event: MouseEvent) {
  if (event.target !== event.currentTarget || dragged.value) return
  close()
}

function handleKeydown(event: KeyboardEvent) {
  if (!props.visible || event.key !== 'Escape') return
  event.stopPropagation()
  close()
}

watch(
  () => [props.visible, props.src],
  () => {
    if (!props.visible) resetView()
  },
)

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="ui-image-preview">
      <div
        v-if="visible && src"
        class="ui-image-preview"
        role="dialog"
        aria-modal="true"
        :aria-label="alt || '图片预览'"
      >
        <button type="button" class="ui-image-preview__close" aria-label="关闭预览" @click="close">
          <X :size="16" />
        </button>
        <div
          :ref="setCanvas"
          class="ui-image-preview__canvas"
          :class="{ 'is-panning': panning }"
          title="滚轮缩放 · 拖拽平移 · 点击切换原始尺寸 · 双击适应窗口"
          @pointerdown="startPan"
          @pointermove="movePan"
          @pointerup="endPan"
          @pointercancel="endPan"
          @wheel.prevent="onWheel"
          @dblclick="resetView"
          @click="onCanvasClick"
        >
          <div class="ui-image-preview__stage" :style="stageStyle">
            <img
              class="ui-image-preview__image"
              :src="src"
              :alt="alt"
              draggable="false"
              @load="handleImageLoad"
              @click.stop="toggleActual"
            />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ui-image-preview {
  position: fixed;
  inset: 0;
  z-index: 300;
  display: flex;
  padding: 0;
  overflow: hidden;
  box-sizing: border-box;
  background: rgba(0, 0, 0, 0.8);
  -webkit-backdrop-filter: blur(2px);
  backdrop-filter: blur(2px);
}

.ui-image-preview__canvas {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.ui-image-preview__canvas.is-panning {
  cursor: grabbing;
}

.ui-image-preview__stage {
  transform-origin: center center;
}

.ui-image-preview__image {
  display: block;
  max-width: none;
  max-height: none;
  border-radius: 6px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
  cursor: zoom-in;
  user-select: none;
  -webkit-user-drag: none;
  animation: ui-image-preview-in 140ms ease-out;
}

.ui-image-preview__close {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.5);
  color: #fff;
  cursor: pointer;
}

.ui-image-preview__close:hover {
  background: rgba(0, 0, 0, 0.75);
}

.ui-image-preview-enter-active,
.ui-image-preview-leave-active {
  transition: opacity 140ms ease;
}

.ui-image-preview-enter-from,
.ui-image-preview-leave-to {
  opacity: 0;
}

@keyframes ui-image-preview-in {
  from {
    opacity: 0;
    transform: scale(0.97);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
</style>
