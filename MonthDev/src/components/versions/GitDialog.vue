<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { GitBranch, X } from 'lucide-vue-next'
import GitWorkspace from './GitWorkspace.vue'

/**
 * 版本管理弹窗：从代码页顶栏的 Git 图标呼出，内部直接复用 GitWorkspace。
 * 宽度占视口 70%（带最小宽度，窄屏自适应铺满）；Esc / 点遮罩关闭。
 */
const props = defineProps<{ projectId: string }>()
const emit = defineEmits<{ (e: 'close'): void }>()

/** Esc 关闭弹窗；里面还开着别的弹窗（UiDialog 的 .ui-dialog-mask）时不抢它的 Esc */
function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (document.querySelector('.ui-dialog-mask')) return
  emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown, true)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown, true)
})
</script>

<template>
  <Teleport to="body">
    <div class="git-dialog-mask" @mousedown.self="emit('close')">
      <section class="git-dialog" role="dialog" aria-modal="true" aria-label="版本管理">
        <header class="git-dialog__head">
          <GitBranch :size="14" />
          <span class="git-dialog__title">版本管理</span>
          <button
            type="button"
            class="git-dialog__close"
            title="关闭版本管理"
            aria-label="关闭版本管理"
            @click="emit('close')"
          >
            <X :size="14" />
          </button>
        </header>
        <div class="git-dialog__body">
          <GitWorkspace :project-id="props.projectId" :active="true" />
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.git-dialog-mask {
  position: fixed;
  inset: 0;
  /* 低于 UiDialog（200）/ 右键菜单（250）：弹窗内的子弹窗、下拉要盖在它上面 */
  z-index: 150;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
  background: var(--mask);
  -webkit-backdrop-filter: blur(1px);
  backdrop-filter: blur(2px);
  animation: git-dialog-mask-in 120ms ease-out;
}

.git-dialog {
  display: flex;
  flex-direction: column;
  /* 宽度占视口 70%，但不小于 960px（够放下 300 列表 + 400 右栏），也不超出遮罩内边距 */
  width: 70vw;
  min-width: 960px;
  max-width: calc(100vw - 48px);
  height: 78vh;
  min-height: 480px;
  max-height: calc(100vh - 48px);
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  box-shadow: var(--shadow-2);
  animation: git-dialog-panel-in 140ms ease-out;
}

.git-dialog__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-muted);
}

.git-dialog__title {
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

.git-dialog__close {
  display: flex;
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
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.git-dialog__close:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.git-dialog__body {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.git-dialog__body > * {
  flex: 1;
  min-width: 0;
}

@keyframes git-dialog-mask-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes git-dialog-panel-in {
  from {
    transform: scale(0.985);
    opacity: 0.6;
  }
  to {
    transform: none;
    opacity: 1;
  }
}

/* 窄屏：放不下 960px 最小宽度时改为铺满遮罩（弹窗内部再靠容器宽度切成上下堆叠） */
@media (max-width: 1040px) {
  .git-dialog {
    width: 100%;
    min-width: 0;
    height: 100%;
  }
}

/* 矮屏：压缩上下留白，把高度还给内容 */
@media (max-height: 700px) {
  .git-dialog-mask {
    padding: 12px;
  }

  .git-dialog {
    height: calc(100vh - 24px);
    max-height: calc(100vh - 24px);
    min-height: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .git-dialog-mask,
  .git-dialog {
    animation: none;
  }

  .git-dialog__close {
    transition: none;
  }
}
</style>
