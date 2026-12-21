<script setup lang="ts">
import SettingsPanels from '../components/settings/SettingsPanels.vue'
</script>

<template>
  <div class="settings-view">
    <header class="settings-view__head">
      <h1 class="settings-view__title">设置</h1>
      <p class="settings-view__desc">
        全局设置：连接与密钥、模型参数、系统提示词、规则与安全策略，对所有项目生效。
      </p>
    </header>

    <SettingsPanels scope="global" />
  </div>
</template>

<style scoped>
.settings-view {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 0;
  color: var(--text);
}

.settings-view__head {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  gap: 4px;
}

.settings-view__title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.settings-view__desc {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}
</style>
