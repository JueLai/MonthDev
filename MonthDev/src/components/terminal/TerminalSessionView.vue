<script setup lang="ts">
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

async function handleRestart(sessionId: string) {
  try {
    await store.restart(props.projectId, sessionId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}
</script>

<template>
  <div class="terminal-panes">
    <TerminalView
      v-for="tab in store.sessions"
      v-show="tab.id === store.activeId"
      :key="tab.id"
      :project-id="projectId"
      :session-id="tab.id"
      :active="tab.id === store.activeId"
      :locked="chatStore.isBusy(tab.id)"
      :readonly="tab.kind === 'command'"
      @exit="store.markExited(tab.id, $event)"
      @restart="handleRestart(tab.id)"
    />
  </div>
</template>

<style scoped>
.terminal-panes {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
</style>
