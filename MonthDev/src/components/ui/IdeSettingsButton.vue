<script setup lang="ts">
import { onMounted } from 'vue'
import { Settings } from 'lucide-vue-next'
import { useIdePrefsStore } from '../../stores/idePrefs'
import { useSettingsPanelStore } from '../../stores/settingsPanel'

/**
 * 设置入口：顶栏齿轮，打开通用设置面板并停在「界面偏好」页。
 *
 * 两条顶栏各挂一个：WorkspaceLayout（导航/项目列表/Agent/文档/…）与 WorkBenchView
 * （编辑器顶栏，与「重启后端」同一行）。面板本身是 App.vue 里唯一的那一份，
 * 界面偏好也在这里触发一次全局同步（store 内部去重，重复调用无副作用）。
 */

const idePrefs = useIdePrefsStore()
const settingsPanel = useSettingsPanelStore()

onMounted(() => void idePrefs.load())

/** 界面偏好是全局习惯（不随项目变化），所以不带 projectId */
function openSettings(): void {
  settingsPanel.open('workbench.interface')
}
</script>

<template>
  <button
    type="button"
    class="ide-settings-button"
    title="IDE 设置"
    aria-label="IDE 设置"
    @click="openSettings"
  >
    <Settings :size="14" />
  </button>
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

@media (prefers-reduced-motion: reduce) {
  .ide-settings-button {
    transition: none;
  }
}
</style>
