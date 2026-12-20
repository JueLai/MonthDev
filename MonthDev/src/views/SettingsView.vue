<script setup lang="ts">
import { ref } from 'vue'
import { FileText, MessageSquare, ShieldAlert, SlidersHorizontal } from 'lucide-vue-next'
import SettingsCommandPolicySection from '../components/settings/SettingsCommandPolicySection.vue'
import SettingsModelParamsSection from '../components/settings/SettingsModelParamsSection.vue'
import SettingsPromptSection from '../components/settings/SettingsPromptSection.vue'
import SettingsRulesSection from '../components/settings/SettingsRulesSection.vue'

type TabKey = 'rules' | 'prompts' | 'model' | 'command'

const TABS = [
  { key: 'rules', label: '规则', icon: FileText },
  { key: 'prompts', label: '系统提示词', icon: MessageSquare },
  { key: 'model', label: '模型参数', icon: SlidersHorizontal },
  { key: 'command', label: '命令策略', icon: ShieldAlert },
] as const

const active = ref<TabKey>('rules')
</script>

<template>
  <div class="settings-view">
    <header class="settings-view__head">
      <h1 class="settings-view__title">设置</h1>
      <p class="settings-view__desc">
        配置全局与项目规则、系统提示词、模型参数和终端命令策略。
      </p>
    </header>

    <nav class="settings-view__tabs" role="tablist" aria-label="设置分类">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        type="button"
        role="tab"
        class="settings-view__tab"
        :class="{ 'is-active': active === tab.key }"
        :aria-selected="active === tab.key"
        @click="active = tab.key"
      >
        <component :is="tab.icon" :size="14" />
        {{ tab.label }}
      </button>
    </nav>

    <section class="settings-view__panel">
      <SettingsRulesSection v-if="active === 'rules'" show-project-select />
      <SettingsPromptSection v-else-if="active === 'prompts'" />
      <SettingsModelParamsSection v-else-if="active === 'model'" />
      <SettingsCommandPolicySection v-else />
    </section>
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

.settings-view__tabs {
  display: flex;
  flex-shrink: 0;
  gap: 4px;
  border-bottom: 1px solid var(--border);
}

.settings-view__tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: -1px;
  padding: 8px 12px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition:
    color 150ms ease,
    border-color 150ms ease;
}

.settings-view__tab:hover {
  color: var(--text);
}

.settings-view__tab.is-active {
  border-bottom-color: var(--accent);
  color: var(--accent-text);
}

.settings-view__panel {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}
</style>
