<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AiBrandWordmark from '../aichat/AiBrandWordmark.vue'
import {
  startBackendRestartGuard,
  stopBackendRestartGuard,
  useBackendRestartGuard,
} from '../../utils/backendRestartGuard'

const { visible } = useBackendRestartGuard()
/** 像素字标：暴露 play() 重新播放「溶解 → 聚合」动画 */
const wordmark = ref<{ play: () => void } | null>(null)

/** 遮罩只在后端真的开始重建后出现（等本轮回答写完的阶段不上锁，不会盖住流式输出） */
const title = '后端正在重启，请稍后'

/** 动画放慢倍率：字标原速一轮约 1.9s，放慢后观感更从容 */
const ANIMATION_SPEED = 1.6
/** 放慢后的单轮时长再加一点余量，播完间隔一拍再重播 */
const REPLAY_MS = Math.round(2_100 * ANIMATION_SPEED)
let replayTimer: number | undefined

function stopReplay(): void {
  if (replayTimer === undefined) return
  window.clearInterval(replayTimer)
  replayTimer = undefined
}

watch(visible, (on) => {
  stopReplay()
  if (!on) return
  replayTimer = window.setInterval(() => wordmark.value?.play(), REPLAY_MS)
})

onMounted(() => startBackendRestartGuard())
onBeforeUnmount(() => {
  stopReplay()
  stopBackendRestartGuard()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="restart-mask">
      <div
        v-if="visible"
        class="restart-mask"
        role="alertdialog"
        aria-modal="true"
        aria-busy="true"
        :aria-label="title"
      >
        <div class="restart-mask__card">
          <AiBrandWordmark
            ref="wordmark"
            class="restart-mask__wordmark"
            ink="#ffffff"
            :speed="ANIMATION_SPEED"
            :max-font-size="280"
          />
          <div class="restart-mask__title">{{ title }}</div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* 全屏遮罩：重启期间挡住所有点击与滚动，强制用户等待；不加卡片，白字直接浮在暗底上 */
.restart-mask {
  position: fixed;
  inset: 0;
  z-index: 400;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(0 0 0 / 58%);
  backdrop-filter: blur(3px);
  cursor: wait;
  user-select: none;
}

.restart-mask__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  width: min(880px, 100%);
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  text-align: center;
}

/* 字标画布按容器宽度自适应，撑满才有像素感 */
.restart-mask__wordmark {
  width: 100%;
}

.restart-mask__title {
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.5;
  text-shadow: 0 1px 10px rgb(0 0 0 / 55%);
}

.restart-mask-enter-active,
.restart-mask-leave-active {
  transition: opacity 180ms ease;
}

.restart-mask-enter-from,
.restart-mask-leave-to {
  opacity: 0;
}
</style>
