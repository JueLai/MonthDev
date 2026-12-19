<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RotateCcw, Server, Sparkles, SquareTerminal, X } from 'lucide-vue-next'
import TerminalView from './TerminalView.vue'
import SshConnectDialog from './SshConnectDialog.vue'
import SshFileTree from './SshFileTree.vue'
import TerminalChatPanel from './TerminalChatPanel.vue'
import { useTerminalStore } from '../../stores/terminal'
import { useTerminalChatStore } from '../../stores/terminalChat'
import { useToastStore } from '../../stores/toast'
import { getErrorMessage } from '../../api/client'
import { createSshHost, deleteSshHost, listSshHosts, updateSshHost, type SshHost, type SshHostInput } from '../../api/ssh'

const props = defineProps<{
  projectId: string
}>()

const store = useTerminalStore()
const chatStore = useTerminalChatStore()
const toast = useToastStore()

const sshOpen = ref(false)
const sshBusy = ref(false)
const chatOpen = ref(true)
const sshHosts = ref<SshHost[]>([])

const TREE_MIN = 160
const TREE_MAX = 520
const CHAT_MIN = 260
const CHAT_MAX = 680

const treeWidth = ref(230)
const chatWidth = ref(340)
const resizing = ref<'tree' | 'chat' | ''>('')
let resizeKind: 'tree' | 'chat' | null = null
let resizeStartX = 0
let resizeStartWidth = 0

function clampWidth(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function startResize(kind: 'tree' | 'chat', event: PointerEvent) {
  event.preventDefault()
  resizeKind = kind
  resizing.value = kind
  resizeStartX = event.clientX
  resizeStartWidth = kind === 'tree' ? treeWidth.value : chatWidth.value
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', handleResizeMove)
  window.addEventListener('pointerup', stopResize)
}

function handleResizeMove(event: PointerEvent) {
  if (!resizeKind) return
  const delta = event.clientX - resizeStartX
  if (resizeKind === 'tree') {
    treeWidth.value = clampWidth(resizeStartWidth + delta, TREE_MIN, TREE_MAX)
  } else {
    chatWidth.value = clampWidth(resizeStartWidth - delta, CHAT_MIN, CHAT_MAX)
  }
}

function stopResize() {
  resizeKind = null
  resizing.value = ''
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  window.removeEventListener('pointermove', handleResizeMove)
  window.removeEventListener('pointerup', stopResize)
}

onBeforeUnmount(() => {
  if (resizeKind) stopResize()
})

const activeSession = computed(
  () => store.sessions.find((item) => item.id === store.activeId) ?? null,
)

async function openInitialSession(id: string, force = false) {
  try {
    await store.ensureLoaded(id, force)
  } catch (error) {
    toast.error(getErrorMessage(error))
    return
  }
  if (store.sessions.length) return
  try {
    await store.create(id)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function handleCreateLocal() {
  try {
    await store.create(props.projectId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function loadHosts() {
  sshHosts.value = await listSshHosts()
}

function openSshDialog() {
  sshOpen.value = true
  loadHosts().catch((error) => toast.error(getErrorMessage(error)))
}

async function handleSshConnect(target: SshHostInput, save: boolean) {
  sshBusy.value = true
  try {
    if (save) {
      await createSshHost(target)
      await loadHosts()
    }
    await store.create(props.projectId, { kind: 'ssh', ssh: target })
    sshOpen.value = false
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    sshBusy.value = false
  }
}

async function handleUpdateHost(id: string, target: SshHostInput) {
  sshBusy.value = true
  try {
    await updateSshHost(id, target)
    await loadHosts()
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    sshBusy.value = false
  }
}

async function handleDeleteHost(id: string) {
  try {
    await deleteSshHost(id)
    await loadHosts()
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function handleClose(sessionId: string) {
  try {
    await store.close(props.projectId, sessionId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function handleRestart(sessionId: string) {
  try {
    await store.restart(props.projectId, sessionId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

onMounted(() => {
  openInitialSession(props.projectId)
})

watch(
  () => props.projectId,
  (id) => {
    if (!id) return
    openInitialSession(id, true)
  },
)
</script>

<template>
  <section class="terminal">
    <header class="terminal__bar">
      <div class="terminal__actions">
        <button
          class="terminal__button"
          type="button"
          :disabled="store.creating"
          @click="handleCreateLocal"
        >
          <SquareTerminal :size="13" />
          新建终端
        </button>
        <button class="terminal__button" type="button" @click="openSshDialog">
          <Server :size="13" />
          SSH 连接
        </button>
        <button
          class="terminal__button"
          type="button"
          :disabled="!store.activeId"
          @click="store.activeId && handleRestart(store.activeId)"
        >
          <RotateCcw :size="13" />
          重启
        </button>
        <button
          class="terminal__button"
          :class="{ 'is-active': chatOpen }"
          type="button"
          @click="chatOpen = !chatOpen"
        >
          <Sparkles :size="13" />
          AI 助手
        </button>
      </div>

      <span class="terminal__divider" aria-hidden="true" />

      <div class="terminal__tabs" role="tablist" aria-label="终端会话">
        <div
          v-for="tab in store.sessions"
          :key="tab.id"
          class="terminal__tab"
          :class="{ 'is-active': tab.id === store.activeId, 'is-exited': tab.state === 'exited' }"
          role="tab"
          :aria-selected="tab.id === store.activeId"
          :title="tab.kind === 'ssh' ? tab.title : `/${tab.cwd}`"
          tabindex="0"
          @click="store.setActive(tab.id)"
          @keydown.enter.prevent="store.setActive(tab.id)"
        >
          <Server v-if="tab.kind === 'ssh'" :size="13" class="terminal__tab-icon" />
          <SquareTerminal v-else :size="13" class="terminal__tab-icon" />
          <span class="terminal__tab-title">{{ store.label(tab) }}</span>
          <span v-if="tab.state === 'exited'" class="terminal__tab-dot" aria-hidden="true" />
          <button
            class="terminal__tab-close"
            type="button"
            title="关闭终端"
            @click.stop="handleClose(tab.id)"
          >
            <X :size="12" />
          </button>
        </div>
      </div>
    </header>

    <div class="terminal__body">
      <div v-if="store.loading && !store.sessions.length" class="terminal__hint">加载中…</div>
      <div v-else-if="!store.sessions.length" class="terminal__hint">
        <SquareTerminal :size="22" />
        <p class="terminal__hint-text">还没有终端会话</p>
        <div class="terminal__hint-actions">
          <button class="terminal__hint-action" type="button" :disabled="store.creating" @click="handleCreateLocal">
            本地终端
          </button>
          <button class="terminal__hint-action" type="button" @click="openSshDialog">
            SSH 连接
          </button>
        </div>
      </div>

      <template v-else>
        <SshFileTree
          v-if="activeSession?.kind === 'ssh'"
          :key="activeSession.id"
          root
          :width="treeWidth"
          :project-id="projectId"
          :session-id="activeSession.id"
        />
        <div
          v-if="activeSession?.kind === 'ssh'"
          class="terminal__splitter"
          :class="{ 'is-active': resizing === 'tree' }"
          role="separator"
          aria-orientation="vertical"
          @pointerdown="startResize('tree', $event)"
        />
        <div class="terminal__panes">
          <TerminalView
            v-for="tab in store.sessions"
            v-show="tab.id === store.activeId"
            :key="tab.id"
            :project-id="projectId"
            :session-id="tab.id"
            :active="tab.id === store.activeId"
            :locked="chatStore.isBusy(tab.id)"
            @exit="store.markExited(tab.id, $event)"
            @restart="handleRestart(tab.id)"
          />
        </div>
        <template v-if="chatOpen && activeSession">
          <div
            class="terminal__splitter"
            :class="{ 'is-active': resizing === 'chat' }"
            role="separator"
            aria-orientation="vertical"
            @pointerdown="startResize('chat', $event)"
          />
          <TerminalChatPanel
            :key="activeSession.id"
            :width="chatWidth"
            :project-id="projectId"
            :session-id="activeSession.id"
            :state="activeSession.state"
          />
        </template>
      </template>
    </div>

    <SshConnectDialog
      v-model:visible="sshOpen"
      :hosts="sshHosts"
      :busy="sshBusy"
      @connect="handleSshConnect"
      @update-host="handleUpdateHost"
      @delete-host="handleDeleteHost"
    />
  </section>
</template>

<style scoped>
.terminal {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  background: var(--surface);
}

.terminal__bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  height: 36px;
  padding: 0 8px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.terminal__tabs {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.terminal__tabs::-webkit-scrollbar {
  display: none;
}

.terminal__tab {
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

.terminal__tab:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.terminal__tab.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: inset 0 0 0 1px var(--border);
}

.terminal__tab.is-exited {
  color: var(--text-subtle);
}

.terminal__tab.is-exited .terminal__tab-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-disabled);
}

.terminal__tab-icon {
  flex-shrink: 0;
}

.terminal__tab-title {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal__tab-close {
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

.terminal__tab-close:hover {
  background: var(--surface-active);
}

.terminal__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
}

.terminal__button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 9px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.terminal__button:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.terminal__button.is-active {
  background: var(--surface-active);
  color: var(--text);
}

.terminal__button:disabled {
  opacity: 0.4;
  cursor: default;
}

.terminal__divider {
  flex-shrink: 0;
  width: 1px;
  height: 16px;
  margin: 0 4px;
  background: var(--border);
}

.terminal__body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.terminal__panes {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.terminal__splitter {
  position: relative;
  flex-shrink: 0;
  width: 5px;
  cursor: col-resize;
  touch-action: none;
}

.terminal__splitter::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 2px;
  width: 1px;
  background: transparent;
  transition: background-color 150ms ease;
  pointer-events: none;
}

.terminal__splitter:hover::after,
.terminal__splitter.is-active::after {
  background: var(--accent);
}

.terminal__hint {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-muted);
  font-size: 13px;
}

.terminal__hint-text {
  margin: 0;
}

.terminal__hint-actions {
  display: flex;
  gap: 8px;
}

.terminal__hint-action {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.terminal__hint-action:hover:not(:disabled) {
  background: var(--surface-hover);
}

.terminal__hint-action:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
