<script setup lang="ts">
import { X } from 'lucide-vue-next'
import UiDialog from '../ui/UiDialog.vue'
import SettingsPanels from '../settings/SettingsPanels.vue'
import type { SettingsTab } from '../../stores/ideSettings'

const props = defineProps<{ visible: boolean; projectId: string; initialTab?: SettingsTab }>()
const emit = defineEmits<{ (e: 'update:visible', value: boolean): void }>()
</script>

<template>
  <!-- plain：不渲染标题栏与底部操作区，容器透明无阴影，弹窗里只留两块独立卡片 -->
  <UiDialog
    :visible="visible"
    title="Agent 设置"
    :width="880"
    plain
    @update:visible="emit('update:visible', $event)"
  >
    <div class="ai-settings">
      <!-- 没有 projectId（独立终端）时退回全局作用域，避免去请求不存在的项目 -->
      <SettingsPanels
        :scope="props.projectId ? 'project' : 'global'"
        :project-id="props.projectId"
        :initial-tab="props.initialTab"
      />
      <button
        type="button"
        class="ai-settings__close"
        title="关闭"
        aria-label="关闭"
        @click="emit('update:visible', false)"
      >
        <X :size="14" />
      </button>
    </div>
  </UiDialog>
</template>

<style scoped>
.ai-settings {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 880px;
  max-width: calc(100vw - 32px);
  height: min(520px, calc(100vh - 64px));
  min-height: 0;
}

/* 关闭按钮浮在右侧卡片的右上角，给 tab 栏右边留出同样的宽度避免压到最后一个 tab */
.ai-settings :deep(.settings-panels__tabs) {
  padding-right: 44px;
}

.ai-settings__close {
  position: absolute;
  top: 6px;
  right: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-settings__close:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.ai-settings__close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .ai-settings__close {
    transition: none;
  }
}
</style>
