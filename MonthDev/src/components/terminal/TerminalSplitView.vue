<script setup lang="ts">
import { computed } from 'vue'
import TerminalView from './TerminalView.vue'
import { getErrorMessage } from '../../api/client'
import { useTerminalChatStore } from '../../stores/terminalChat'
import { useTerminalStore } from '../../stores/terminal'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  projectId: string
}>()

const store = useTerminalStore()
const chatStore = useTerminalChatStore()
const toast = useToastStore()

const direction = computed(() => store.activeGroup?.direction ?? 'row')
const paneIds = computed(() => new Set(store.activeGroup?.sessionIds ?? []))

function isPaneVisible(sessionId: string) {
  return paneIds.value.has(sessionId)
}

async function handleRestart(sessionId: string) {
  try {
    await store.restart(props.projectId, sessionId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}
</script>

<template>
  <div class="terminal-split" :class="`is-${direction}`">
    <TerminalView
      v-for="tab in store.sessions"
      v-show="isPaneVisible(tab.id)"
      :key="tab.id"
      :project-id="projectId"
      :session-id="tab.id"
      :active="tab.id === store.activeId"
      :locked="chatStore.isBusy(tab.id)"
      :readonly="tab.kind === 'command'"
      @pointerdown="store.setActive(tab.id)"
      @exit="store.markExited(tab.id, $event)"
      @restart="handleRestart(tab.id)"
    />
  </div>
</template>

<style scoped>
.terminal-split {
  display: flex;
  flex: 1;
  gap: 1px;
  min-width: 0;
  min-height: 0;
  background: var(--border);
}

.terminal-split.is-row {
  flex-direction: row;
}

.terminal-split.is-column {
  flex-direction: column;
}

.terminal-split :deep(.terminal-pane) {
  min-width: 0;
}
</style>
