<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AiBrandWordmark from '../aichat/AiBrandWordmark.vue'
import {
  forceRestartNow,
  startBackendRestartGuard,
  stopBackendRestartGuard,
  useBackendRestartGuard,
} from '../../utils/backendRestartGuard'

const { visible, stage, blocking } = useBackendRestartGuard()
/** 像素字标：暴露 play() 重新播放「溶解 → 聚合」动画 */
const wordmark = ref<{ play: () => void } | null>(null)

/** 排队等 Agent 结束，还是已经开始重建：两者花费的时间完全不同，文案必须分开 */
const waiting = computed(() => stage.value === 'waiting')
const title = computed(() =>
  waiting.value ? '等待正在运行的 Agent 结束后重启后端' : '后端正在重启，请稍后'
)
const forcing = ref(false)

async function forceRestart(): Promise<void> {
  if (forcing.value) return
  forcing.value = true
  try {
    await forceRestartNow()
  } finally {
    forcing.value = false
  }
}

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
          <template v-if="waiting">
            <div v-if="blocking.length" class="restart-mask__note">
              {{ blocking.join(' · ') }}
            </div>
            <button
              type="button"
              class="restart-mask__force"
              :disabled="forcing"
              @click="forceRestart"
            >
              {{ forcing ? '正在重启…' : '不等了，立即重启' }}
            </button>
            <div class="restart-mask__hint">立即重启会中断上面这些 Agent 当前的工作</div>
          </template>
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

.restart-mask__note {
  max-width: 100%;
  color: rgb(255 255 255 / 78%);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
}

.restart-mask__hint {
  color: rgb(255 255 255 / 55%);
  font-size: 11px;
}

.restart-mask__force {
  margin-top: 4px;
  padding: 6px 14px;
  border: 1px solid rgb(255 255 255 / 35%);
  border-radius: 6px;
  background: rgb(255 255 255 / 12%);
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease;
}

.restart-mask__force:hover:not(:disabled) {
  background: rgb(255 255 255 / 22%);
  border-color: rgb(255 255 255 / 55%);
}

.restart-mask__force:disabled {
  cursor: progress;
  opacity: 0.7;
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
