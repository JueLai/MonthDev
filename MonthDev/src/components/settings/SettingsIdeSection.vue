<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { useIdePrefsStore } from '../../stores/idePrefs'
import { useToastStore } from '../../stores/toast'

/**
 * 界面偏好页的「自定义区块」：字段本身已经搬到 fields.ts 的 schema（IDE_PREF_SECTIONS，
 * 由 SettingsPage 渲染成标准设置项），这里只剩两件带逻辑的东西：
 *  - 项目作用域下的一句提示（界面偏好是全局习惯）
 *  - 本地已改但还没同步到后端时的同步状态条 +「立即同步」
 */

const props = defineProps<{
  /** 在项目作用域下打开时提醒一句：这里的改动对所有项目生效 */
  scope?: 'global' | 'project'
}>()

const ide = useIdePrefsStore()
const toast = useToastStore()

async function syncNow(): Promise<void> {
  await ide.flush()
  if (ide.pending) toast.error('已保存到本地，暂未同步到服务器')
  else toast.success('界面配置已同步到服务器')
}
</script>

<template>
  <div class="ide-prefs">
    <p v-if="props.scope === 'project'" class="ide-prefs__note">
      界面偏好是全局习惯，在这里改动对所有项目生效。
    </p>

    <div v-if="ide.pending" class="ide-prefs__bar">
      <span class="ide-prefs__state">已保存到本地，尚未同步到服务器</span>
      <UiButton variant="secondary" size="sm" :loading="ide.syncing" @click="syncNow">
        立即同步
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.ide-prefs {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ide-prefs__note {
  margin: 0;
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.5;
}

.ide-prefs__bar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ide-prefs__state {
  flex: 1;
  min-width: 0;
  color: var(--warning);
  font-size: 12px;
  line-height: 1.5;
}
</style>
