<script setup lang="ts">
import { useRouter } from 'vue-router'
import { SlidersHorizontal } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import SettingsPanels from '../settings/SettingsPanels.vue'

const props = defineProps<{ visible: boolean; projectId: string }>()
const emit = defineEmits<{ (e: 'update:visible', value: boolean): void }>()

const router = useRouter()

function openFullSettings() {
  emit('update:visible', false)
  void router.push('/settings')
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="July 设置"
    :icon="SlidersHorizontal"
    :width="820"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="ai-settings">
      <SettingsPanels scope="project" :project-id="props.projectId" />
    </div>

    <template #actions>
      <UiButton variant="secondary" @click="openFullSettings">打开全局设置</UiButton>
      <UiButton variant="primary" @click="emit('update:visible', false)">完成</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.ai-settings {
  display: flex;
  flex-direction: column;
  height: 480px;
  min-height: 0;
  --settings-panel-bg: var(--bg);
}
</style>
