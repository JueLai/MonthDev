<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { FileText, MessageSquare, ShieldAlert, SlidersHorizontal } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import SettingsCommandPolicySection from '../settings/SettingsCommandPolicySection.vue'
import SettingsModelParamsSection from '../settings/SettingsModelParamsSection.vue'
import SettingsPromptSection from '../settings/SettingsPromptSection.vue'
import SettingsRulesSection from '../settings/SettingsRulesSection.vue'

type TabKey = 'model' | 'rules' | 'prompts' | 'command'

const props = defineProps<{ visible: boolean; projectId: string }>()
const emit = defineEmits<{ (e: 'update:visible', value: boolean): void }>()

const TABS = [
  { key: 'model', label: '模型参数', icon: SlidersHorizontal },
  { key: 'rules', label: '规则', icon: FileText },
  { key: 'prompts', label: '系统提示词', icon: MessageSquare },
  { key: 'command', label: '命令策略', icon: ShieldAlert },
] as const

const router = useRouter()
const active = ref<TabKey>('model')

watch(
  () => props.visible,
  (visible) => {
    if (visible) active.value = 'model'
  },
)

function openFullSettings() {
  emit('update:visible', false)
  void router.push('/settings')
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="AI 设置"
    :icon="SlidersHorizontal"
    :width="780"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="ai-settings">
      <nav class="ai-settings__tabs" role="tablist" aria-label="AI 设置分类">
        <button
          v-for="tab in TABS"
          :key="tab.key"
          type="button"
          role="tab"
          class="ai-settings__tab"
          :class="{ 'is-active': active === tab.key }"
          :aria-selected="active === tab.key"
          @click="active = tab.key"
        >
          <component :is="tab.icon" :size="13" />
          {{ tab.label }}
        </button>
      </nav>

      <div class="ai-settings__body">
        <SettingsModelParamsSection v-if="active === 'model'" />
        <SettingsRulesSection v-else-if="active === 'rules'" :project-id="projectId" />
        <SettingsPromptSection v-else-if="active === 'prompts'" />
        <SettingsCommandPolicySection v-else />
      </div>
    </div>

    <template #actions>
      <UiButton variant="secondary" @click="openFullSettings">打开完整设置</UiButton>
      <UiButton variant="primary" @click="emit('update:visible', false)">完成</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.ai-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-settings__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 2px;
  border-radius: 6px;
  background: var(--surface-muted);
}

.ai-settings__tab {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-settings__tab:hover {
  color: var(--text);
}

.ai-settings__tab.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-1);
}

.ai-settings__body {
  height: 440px;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
}
</style>
