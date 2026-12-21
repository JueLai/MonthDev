<script setup lang="ts">
import { Maximize2, Minus, Plus } from 'lucide-vue-next'
import { useImageZoom } from '../../utils/imageZoom'

const props = withDefaults(
  defineProps<{
    src: string
    alt?: string
  }>(),
  { alt: '' },
)

const zoom = useImageZoom()
const {
  STEP,
  setCanvas,
  percent,
  stageStyle,
  panning,
  fitted,
  handleImageLoad,
  onWheel,
  startPan,
  movePan,
  endPan,
  resetView,
  zoomBy,
} = zoom
</script>

<template>
  <div
    :ref="setCanvas"
    class="image-viewer"
    :class="{ 'is-panning': panning }"
    title="滚轮缩放 · 拖拽平移 · 双击适应窗口"
    @pointerdown="startPan"
    @pointermove="movePan"
    @pointerup="endPan"
    @pointercancel="endPan"
    @wheel.prevent="onWheel"
    @dblclick="resetView"
  >
    <div class="image-viewer__stage" :style="stageStyle">
      <img
        class="image-viewer__img"
        :src="props.src"
        :alt="props.alt"
        draggable="false"
        @load="handleImageLoad"
      />
    </div>

    <div class="image-viewer__tools" @pointerdown.stop @wheel.stop>
      <button
        type="button"
        class="image-viewer__btn"
        title="缩小"
        aria-label="缩小"
        @click="zoomBy(1 / STEP)"
      >
        <Minus :size="13" />
      </button>
      <span class="image-viewer__scale">{{ percent }}</span>
      <button
        type="button"
        class="image-viewer__btn"
        title="放大"
        aria-label="放大"
        @click="zoomBy(STEP)"
      >
        <Plus :size="13" />
      </button>
      <button
        type="button"
        class="image-viewer__btn"
        :disabled="fitted"
        title="适应窗口"
        aria-label="适应窗口"
        @click="resetView"
      >
        <Maximize2 :size="13" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.image-viewer {
  position: relative;
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 0;
  overflow: hidden;
  background: var(--surface-muted);
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.image-viewer.is-panning {
  cursor: grabbing;
}

.image-viewer__stage {
  transform-origin: center center;
}

.image-viewer__img {
  display: block;
  max-width: none;
  max-height: none;
  border-radius: 4px;
  box-shadow: var(--shadow-1);
  -webkit-user-drag: none;
}

.image-viewer__tools {
  position: absolute;
  top: 10px;
  right: 12px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  box-shadow: var(--shadow-1);
  cursor: default;
}

.image-viewer__scale {
  min-width: 44px;
  color: var(--text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.image-viewer__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color 120ms ease;
}

.image-viewer__btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.image-viewer__btn:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.image-viewer__btn:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
</style>
