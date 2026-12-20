<script setup lang="ts">
import { computed, ref } from 'vue'
import { Folder, Settings } from 'lucide-vue-next'
import ProjectSettingsDialog from '../workspace/ProjectSettingsDialog.vue'
import ControlCard from './ControlCard.vue'
import UiAvatar from '../ui/UiAvatar.vue'
import UiButton from '../ui/UiButton.vue'
import type { Project } from '../../api/types'
import { formatRelativeTime } from '../../utils/time'

const props = defineProps<{
  project: Project | null
}>()

const emit = defineEmits<{
  (e: 'updated', project: Project): void
}>()

const settingsOpen = ref(false)

const sourceLabel = computed(() => {
  const type = props.project?.source.type
  if (type === 'git') return 'Git 仓库'
  if (type === 'local') return '本地导入'
  if (type === 'self') return '内置自身项目'
  return '空项目'
})
</script>

<template>
  <ControlCard title="项目信息" :icon="Folder" body-height="240px">
    <template #actions>
      <UiButton variant="ghost" size="sm" :disabled="!project" @click="settingsOpen = true">
        <Settings :size="13" />
        设置
      </UiButton>
    </template>

    <div class="info">
      <div class="info__head">
        <UiAvatar :src="project?.logo_url" :name="project?.name ?? ''" :size="40" />
        <span class="info__name">{{ project?.name ?? '—' }}</span>
      </div>

      <p class="info__desc">{{ project?.description || '暂无描述' }}</p>

      <dl class="info__meta">
        <div class="info__item">
          <dt>语言</dt>
          <dd>{{ project?.language || '—' }}</dd>
        </div>
        <div class="info__item">
          <dt>文件</dt>
          <dd>{{ project?.files ?? 0 }}</dd>
        </div>
        <div class="info__item">
          <dt>来源</dt>
          <dd>{{ sourceLabel }}</dd>
        </div>
        <div class="info__item">
          <dt>更新</dt>
          <dd>{{ project ? formatRelativeTime(project.updated_at) : '—' }}</dd>
        </div>
      </dl>
    </div>

    <ProjectSettingsDialog
      v-model:visible="settingsOpen"
      :project="project"
      @updated="emit('updated', $event)"
    />
  </ControlCard>
</template>

<style scoped>
.info {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  box-sizing: border-box;
  padding: 12px;
}

.info__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.info__name {
  flex: 1;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.info__desc {
  flex: 1;
  min-height: 0;
  margin: 0;
  overflow-y: auto;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.info__meta {
  display: grid;
  flex-shrink: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}

.info__item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 6px 8px;
  border-radius: 4px;
  background: var(--surface-muted);
}

.info__item dt {
  color: var(--text-subtle);
  font-size: 10px;
}

.info__item dd {
  overflow: hidden;
  margin: 0;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
