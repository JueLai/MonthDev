<script setup lang="ts">
import ProjectInfoCard from './ProjectInfoCard.vue'
import ProjectSizeCard from './ProjectSizeCard.vue'
import ScriptListCard from './ScriptListCard.vue'
import TaskListCard from './TaskListCard.vue'
import TerminalListCard from './TerminalListCard.vue'
import type { Project } from '../../api/types'

defineProps<{
  projectId: string
  project: Project | null
}>()

const emit = defineEmits<{
  (e: 'open-terminal', sessionId: string): void
  (e: 'open-file', path: string): void
  (e: 'updated', project: Project): void
}>()
</script>

<template>
  <div class="control-panel">
    <div class="control-panel__grid">
      <div class="control-panel__cell is-info">
        <ProjectInfoCard :project="project" @updated="emit('updated', $event)" />
      </div>
      <div class="control-panel__cell is-scripts">
        <ScriptListCard
          :project-id="projectId"
          @open-file="emit('open-file', $event)"
        />
      </div>
      <div class="control-panel__cell is-size">
        <ProjectSizeCard :project-id="projectId" />
      </div>
      <div class="control-panel__cell is-terminals">
        <TerminalListCard :project-id="projectId" @open-terminal="emit('open-terminal', $event)" />
      </div>
      <div class="control-panel__cell is-tasks">
        <TaskListCard :project-id="projectId" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.control-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 16px;
  overflow-y: auto;
  background: var(--bg);
  /* 以面板自身宽度驱动卡片栅格，侧栏或 AI 面板挤压时也能正确折行 */
  container-type: inline-size;
  container-name: control-panel;
}

.control-panel__grid {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: 12px;
  align-items: stretch;
}

@container control-panel (min-width: 1001px) {
  .control-panel__grid {
    grid-template-rows: auto minmax(336px, 1fr);
  }
}

.control-panel__cell {
  min-width: 0;
}

.is-info {
  grid-column: span 4;
}

.is-scripts {
  grid-column: span 4;
}

.is-size {
  grid-column: span 4;
}

.is-terminals {
  grid-column: span 5;
}

.is-tasks {
  grid-column: span 7;
}

@container control-panel (max-width: 1000px) {
  .is-info,
  .is-scripts {
    grid-column: span 6;
  }

  .is-size,
  .is-terminals,
  .is-tasks {
    grid-column: span 12;
  }
}

/* 面板过窄时全部改为单列，卡片各占一行 */
@container control-panel (max-width: 640px) {
  .is-info,
  .is-scripts,
  .is-size,
  .is-terminals,
  .is-tasks {
    grid-column: span 12;
  }
}
</style>
