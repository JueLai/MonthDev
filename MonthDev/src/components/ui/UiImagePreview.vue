<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'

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

/** 是否按原始尺寸显示，默认适应窗口放大展示 */
const actual = ref(false)

function close() {
  emit('update:visible', false)
}

/** 点击遮罩关闭，点击图片在“适应窗口”与“原始尺寸”间切换 */
function onMaskClick(event: MouseEvent) {
  if (event.target === event.currentTarget) close()
}

function handleKeydown(event: KeyboardEvent) {
  if (!props.visible || event.key !== 'Escape') return
  event.stopPropagation()
  close()
}

watch(
  () => [props.visible, props.src],
  () => {
    actual.value = false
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
        @click="onMaskClick"
      >
        <button type="button" class="ui-image-preview__close" aria-label="关闭预览" @click="close">
          <X :size="16" />
        </button>
        <img
          class="ui-image-preview__image"
          :class="{ 'is-actual': actual }"
          :src="src"
          :alt="alt"
          :title="actual ? '点击适应窗口' : '点击查看原始尺寸'"
          @click.stop="actual = !actual"
        />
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
  padding: 32px 32px 32px;
  overflow: auto;
  box-sizing: border-box;
  background: rgba(0, 0, 0, 0.8);
  -webkit-backdrop-filter: blur(2px);
  backdrop-filter: blur(2px);
}

.ui-image-preview__image {
  margin: auto;
  max-width: 100%;
  max-height: 100%;
  border-radius: 6px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
  cursor: zoom-in;
  user-select: none;
  animation: ui-image-preview-in 140ms ease-out;
}

.ui-image-preview__image.is-actual {
  max-width: none;
  max-height: none;
  cursor: zoom-out;
}

.ui-image-preview__close {
  position: fixed;
  top: 16px;
  right: 16px;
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
