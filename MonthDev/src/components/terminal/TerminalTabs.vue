<script setup lang="ts">
import { Server, SquareTerminal, X } from 'lucide-vue-next'
import { getErrorMessage } from '../../api/client'
import { useTerminalStore } from '../../stores/terminal'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  projectId: string
}>()

const store = useTerminalStore()
const toast = useToastStore()

async function handleClose(sessionId: string) {
  try {
    await store.close(props.projectId, sessionId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}
</script>

<template>
  <div class="terminal-tabs" role="tablist" aria-label="终端会话">
    <div
      v-for="tab in store.sessions"
      :key="tab.id"
      class="terminal-tabs__tab"
      :class="{ 'is-active': tab.id === store.activeId, 'is-exited': tab.state === 'exited' }"
      role="tab"
      :aria-selected="tab.id === store.activeId"
      :title="tab.kind === 'ssh' ? tab.title : `/${tab.cwd}`"
      tabindex="0"
      @click="store.setActive(tab.id)"
      @keydown.enter.prevent="store.setActive(tab.id)"
    >
      <Server v-if="tab.kind === 'ssh'" :size="13" class="terminal-tabs__icon" />
      <SquareTerminal v-else :size="13" class="terminal-tabs__icon" />
      <span class="terminal-tabs__title">{{ store.label(tab) }}</span>
      <span v-if="tab.state === 'exited'" class="terminal-tabs__dot" aria-hidden="true" />
      <button
        class="terminal-tabs__close"
        type="button"
        title="关闭终端"
        @click.stop="handleClose(tab.id)"
      >
        <X :size="12" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.terminal-tabs {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 2px;
  min-width: 0;
  height: 100%;
  overflow-x: auto;
  scrollbar-width: none;
}

.terminal-tabs::-webkit-scrollbar {
  display: none;
}

.terminal-tabs__tab {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 4px 0 8px;
  border-radius: 4px;
  color: var(--text);
  font-size: 13px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.terminal-tabs__tab:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.terminal-tabs__tab.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--border);
}

.terminal-tabs__tab.is-exited {
  color: var(--text-subtle);
}

.terminal-tabs__tab.is-exited .terminal-tabs__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-disabled);
}

.terminal-tabs__tab:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.terminal-tabs__icon {
  flex-shrink: 0;
}

.terminal-tabs__title {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-tabs__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.terminal-tabs__close:hover {
  background: var(--surface-active);
}

@media (prefers-reduced-motion: reduce) {
  .terminal-tabs__tab {
    transition: none;
  }
}
</style>
