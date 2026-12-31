<script setup lang="ts">
import { onMounted } from 'vue'
import { Settings } from 'lucide-vue-next'
import AiChatSettingsDialog from '../aichat/AiChatSettingsDialog.vue'
import { useIdePrefsStore } from '../../stores/idePrefs'
import { useIdeSettingsStore } from '../../stores/ideSettings'

/**
 * IDE 设置入口：顶栏齿轮 + 设置弹窗（停在「界面」tab）。
 *
 * 两条顶栏各挂一个：WorkspaceLayout（导航/项目列表/Agent/文档/…）与 WorkBenchView
 * （编辑器顶栏，与「重启后端」同一行）。弹窗与开关态共用 stores/ideSettings，
 * 界面偏好也在这里触发一次全局同步（store 内部去重，重复调用无副作用）。
 */

const props = defineProps<{
  /** 导航页的顶栏半透明：图标要加不透明的圆角底，否则浮在壁纸上看不清 */
  solid?: boolean
}>()

const idePrefs = useIdePrefsStore()
const ideSettings = useIdeSettingsStore()

onMounted(() => void idePrefs.load())
</script>

<template>
  <button
    type="button"
    class="ide-settings-button"
    :class="{ 'is-solid': props.solid }"
    title="IDE 设置"
    aria-label="IDE 设置"
    @click="ideSettings.open('ide')"
  >
    <Settings :size="14" />
  </button>

  <!-- IDE 配置是全局习惯（不随项目变化），所以不传 projectId -->
  <AiChatSettingsDialog
    :visible="ideSettings.visible"
    project-id=""
    :initial-tab="ideSettings.tab"
    @update:visible="ideSettings.visible = $event"
  />
</template>

<style scoped>
.ide-settings-button {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--banner-text-muted);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ide-settings-button:hover {
  background: var(--banner-surface);
  color: var(--banner-text);
}

.ide-settings-button:focus-visible {
  outline: 1px solid var(--banner-focus);
  outline-offset: -1px;
}

.ide-settings-button.is-solid {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-muted);
}

.ide-settings-button.is-solid:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
  color: var(--text);
}

@media (prefers-reduced-motion: reduce) {
  .ide-settings-button {
    transition: none;
  }
}
</style>
