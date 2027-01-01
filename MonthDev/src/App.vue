<script setup lang="ts">
import { onErrorCaptured, ref } from 'vue'
import UiBackendRestartOverlay from './components/ui/UiBackendRestartOverlay.vue'
import UiMermaidPreview from './components/ui/UiMermaidPreview.vue'
import SettingsShell from './components/settings/SettingsShell.vue'
import UiToastHost from './components/ui/UiToastHost.vue'
import UiTextEditMenu from './components/ui/UiTextEditMenu.vue'
import { getErrorMessage } from './api/client'

/**
 * 渲染兜底：某个子组件在 setup / 渲染时抛错（例如漏了 import、store 初始化失败），
 * 以前会把整个工作台挂掉、界面全白，连自举入口都进不去。
 * 这里接住错误，改成一块可恢复的错误面板，其余基础设施（toast 等）继续工作。
 */
const crashMessage = ref('')
const crashStack = ref('')

onErrorCaptured((error) => {
  crashMessage.value = getErrorMessage(error) || '未知错误'
  crashStack.value = error instanceof Error ? (error.stack ?? '') : String(error)
  // 阻止错误继续往上冒：否则 Vue 会卸载整棵子树
  return false
})

/** 重试：清掉错误，重新挂载视图 */
function retry() {
  crashMessage.value = ''
  crashStack.value = ''
}

function reload() {
  window.location.reload()
}
</script>

<template>
  <div v-if="crashMessage" class="app-crash" role="alert">
    <h1 class="app-crash__title">界面渲染出错</h1>
    <p class="app-crash__message">{{ crashMessage }}</p>
    <pre v-if="crashStack" class="app-crash__stack">{{ crashStack }}</pre>
    <div class="app-crash__actions">
      <button type="button" class="app-crash__button" @click="retry">重试</button>
      <button type="button" class="app-crash__button is-primary" @click="reload">刷新页面</button>
    </div>
  </div>
  <RouterView v-else />
  <!-- 通用设置面板：全应用唯一一份，开合与当前页面由 stores/settingsPanel 管 -->
  <SettingsShell />
  <UiToastHost />
  <UiTextEditMenu />
  <UiMermaidPreview />
  <UiBackendRestartOverlay />
</template>

<style scoped>
.app-crash {
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-sizing: border-box;
  max-width: 720px;
  margin: 12vh auto 0;
  padding: 20px 22px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text);
}

.app-crash__title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.app-crash__message {
  margin: 0;
  color: var(--text-subtle);
  font-size: 13px;
  line-height: 1.6;
  word-break: break-word;
}

.app-crash__stack {
  max-height: 220px;
  margin: 0;
  padding: 10px;
  overflow: auto;
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.app-crash__actions {
  display: flex;
  gap: 8px;
}

.app-crash__button {
  height: 30px;
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
}

.app-crash__button.is-primary {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
}
</style>
