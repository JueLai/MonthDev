<script setup lang="ts">
import { ref } from 'vue'
import { FileText, KeyRound, MessageSquare, ShieldAlert, SlidersHorizontal } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import { getErrorMessage } from '../../api/client'
import { clearProjectAgentConfig } from '../../api/settings'
import { useToastStore } from '../../stores/toast'
import SettingsCommandPolicySection from './SettingsCommandPolicySection.vue'
import SettingsConnectionsSection from './SettingsConnectionsSection.vue'
import SettingsFileGuardSection from './SettingsFileGuardSection.vue'
import SettingsModelParamsSection from './SettingsModelParamsSection.vue'
import SettingsProjectOverrides from './SettingsProjectOverrides.vue'
import SettingsPromptSection from './SettingsPromptSection.vue'
import SettingsRulesSection from './SettingsRulesSection.vue'

type PanelKey = 'connections' | 'model' | 'prompts' | 'rules' | 'security'

/**
 * 治理配置的统一面板：Workspace /settings 页面与 Workbench 的 July 设置弹窗共用同一套字段与校验，
 * 作用域由 scope 决定：global 写 SQLite（对所有项目生效），project 写 .monthdev/（仅当前项目生效）。
 */
const props = withDefaults(
  defineProps<{
    /** global = 全局默认（对所有项目生效）；project = 项目覆盖（仅当前项目生效） */
    scope?: 'global' | 'project'
    projectId?: string
  }>(),
  { scope: 'global', projectId: '' },
)

const PANELS = [
  { key: 'connections', label: '连接与密钥', icon: KeyRound },
  { key: 'model', label: '模型参数', icon: SlidersHorizontal },
  { key: 'prompts', label: '系统提示词', icon: MessageSquare },
  { key: 'rules', label: '规则', icon: FileText },
  { key: 'security', label: '安全策略', icon: ShieldAlert },
] as const

const toast = useToastStore()
const active = ref<PanelKey>('connections')
/** 清空覆盖后用它强制重建项目面板，重新拉取配置 */
const reloadKey = ref(0)
const clearing = ref(false)

async function clearOverrides() {
  if (clearing.value) return
  clearing.value = true
  try {
    await clearProjectAgentConfig(props.projectId)
    reloadKey.value += 1
    toast.success('已清空本项目的全部覆盖')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    clearing.value = false
  }
}
</script>

<template>
  <div class="settings-panels">
    <nav class="settings-panels__tabs" role="tablist" aria-label="设置分类">
      <button
        v-for="panel in PANELS"
        :key="panel.key"
        type="button"
        role="tab"
        class="settings-panels__tab"
        :class="{ 'is-active': active === panel.key }"
        :aria-selected="active === panel.key"
        @click="active = panel.key"
      >
        <component :is="panel.icon" :size="13" />
        {{ panel.label }}
      </button>
    </nav>

    <p class="settings-panels__scope">
      <template v-if="props.scope === 'project'">
        仅对当前项目生效：覆盖保存在 <code>.monthdev/agent.json</code>
      </template>
      <template v-else>全局默认：这里的修改会对所有项目生效</template>
    </p>

    <section class="settings-panels__body">
      <template v-if="props.scope === 'project'">
        <SettingsProjectOverrides
          v-if="active === 'connections'"
          :key="`c-${reloadKey}`"
          :project-id="props.projectId"
          group="connection"
        />
        <SettingsProjectOverrides
          v-else-if="active === 'model'"
          :key="`m-${reloadKey}`"
          :project-id="props.projectId"
          group="params"
        />
        <SettingsPromptSection
          v-else-if="active === 'prompts'"
          :key="`p-${reloadKey}`"
          :project-id="props.projectId"
        />
        <SettingsRulesSection
          v-else-if="active === 'rules'"
          :key="`r-${reloadKey}`"
          :project-id="props.projectId"
          :show-project-select="false"
        />
        <div v-else :key="`s-${reloadKey}`" class="settings-panels__stack">
          <SettingsCommandPolicySection :project-id="props.projectId" />
          <SettingsFileGuardSection :project-id="props.projectId" />
        </div>
      </template>

      <template v-else>
        <SettingsConnectionsSection v-if="active === 'connections'" />
        <SettingsModelParamsSection v-else-if="active === 'model'" />
        <SettingsPromptSection v-else-if="active === 'prompts'" />
        <SettingsRulesSection v-else-if="active === 'rules'" show-project-select />
        <div v-else class="settings-panels__stack">
          <SettingsCommandPolicySection />
          <SettingsFileGuardSection />
        </div>
      </template>
    </section>

    <footer v-if="props.scope === 'project'" class="settings-panels__footer">
      <UiButton variant="secondary" size="sm" :loading="clearing" @click="clearOverrides">
        清空本项目全部覆盖
      </UiButton>
    </footer>
  </div>
</template>

<style scoped>
.settings-panels {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  color: var(--text);
}

.settings-panels__notice {
  margin: 0;
  padding: 12px 14px;
  border: 1px dashed var(--border);
  border-radius: 6px;
  color: var(--text-subtle);
  font-size: 13px;
  line-height: 1.6;
}

.settings-panels__scope {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
}

.settings-panels__scope code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-muted);
  font-size: 11px;
}

.settings-panels__footer {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
}

.settings-panels__tabs {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 4px;
  border-bottom: 1px solid var(--border);
}

.settings-panels__tab {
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
  white-space: nowrap;
  cursor: pointer;
  transition:
    color 150ms ease,
    border-color 150ms ease;
}

.settings-panels__tab:hover {
  color: var(--text);
}

.settings-panels__tab.is-active {
  border-bottom-color: var(--accent);
  color: var(--accent-text);
}

.settings-panels__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--settings-panel-bg, var(--surface));
}

.settings-panels__stack {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
</style>
