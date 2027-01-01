<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Plus, RefreshCw, Server, SquareTerminal, X } from 'lucide-vue-next'
import ControlCard from './ControlCard.vue'
import UiButton from '../ui/UiButton.vue'
import { getErrorMessage } from '../../api/client'
import { useIdePrefsStore } from '../../stores/idePrefs'
import { useSettingsPanelStore } from '../../stores/settingsPanel'
import { useTerminalStore } from '../../stores/terminal'
import { useToastStore } from '../../stores/toast'
import type { TerminalSession } from '../../api/terminal'

const props = defineProps<{
  projectId: string
}>()

const emit = defineEmits<{
  (e: 'open-terminal', sessionId: string): void
}>()

const store = useTerminalStore()
const toast = useToastStore()
const idePrefs = useIdePrefsStore()
const settingsPanel = useSettingsPanelStore()

/** 「去设置」：打开通用设置面板的「界面偏好」页（控制台 Agent 终端开关在那里） */
function openSettings(): void {
  settingsPanel.open('workbench.interface')
}
const refreshing = ref(false)

/** 运行中的终端：Agent 自动打开的终端按 IDE 偏好决定要不要列在控制台 */
const running = computed(() =>
  store.sessions.filter(
    (session) =>
      session.state === 'running' &&
      (idePrefs.prefs.showAgentTerminals || session.owner !== 'agent'),
  ),
)

/** 被偏好隐藏掉的 Agent 终端数量：>0 时底部给一条提示，避免用户以为终端丢了 */
const hiddenAgentCount = computed(() => {
  if (idePrefs.prefs.showAgentTerminals) return 0
  return store.sessions.filter(
    (session) => session.state === 'running' && session.owner === 'agent',
  ).length
})

function createdText(session: TerminalSession) {
  const date = new Date(session.created_at)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

async function refresh() {
  if (!props.projectId) return
  refreshing.value = true
  try {
    // 面板每次出现都以后端为准，保证主终端页关闭的会话也会同步消失
    await store.load(props.projectId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    refreshing.value = false
  }
}

async function createTerminal() {
  try {
    await store.create(props.projectId)
    if (store.activeId) emit('open-terminal', store.activeId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

function openTerminal(session: TerminalSession) {
  store.setActive(session.id)
  emit('open-terminal', session.id)
}

async function closeTerminal(session: TerminalSession) {
  try {
    await store.close(props.projectId, session.id)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    // 关闭后重新拉取，防止后端会话残留时界面与实际不一致
    await refresh()
  }
}

onMounted(() => void refresh())
watch(
  () => props.projectId,
  () => void refresh(),
)
</script>

<template>
  <ControlCard
    title="终端"
    :icon="SquareTerminal"
    :count="running.length"
    body-height="300px"
    fill
  >
    <template #actions>
      <UiButton variant="ghost" size="sm" :loading="refreshing" @click="refresh">
        <RefreshCw v-if="!refreshing" :size="13" />
      </UiButton>
      <UiButton variant="secondary" size="sm" :loading="store.creating" @click="createTerminal">
        <Plus :size="13" />
        新建
      </UiButton>
    </template>

    <div v-if="store.loading && !store.sessions.length" class="terminal-list__state">
      加载中…
    </div>
    <div v-else-if="!running.length" class="terminal-list__state">
      没有运行中的终端
    </div>
    <div v-else class="terminal-list">
      <div
        v-for="session in running"
        :key="session.id"
        class="terminal-list__item"
        role="button"
        tabindex="0"
        @click="openTerminal(session)"
        @keydown.enter="openTerminal(session)"
      >
        <span class="terminal-list__icon">
          <Server v-if="session.kind === 'ssh'" :size="14" />
          <SquareTerminal v-else :size="14" />
        </span>
        <span class="terminal-list__text">
          <span class="terminal-list__title">{{ store.label(session) }}</span>
          <span class="terminal-list__meta">
            {{ session.kind === 'ssh' ? session.ssh?.host : `/${session.cwd || ''}` }}
          </span>
        </span>
        <span v-if="session.owner === 'agent'" class="terminal-list__agent">Agent</span>
        <span v-if="session.attached" class="terminal-list__badge">已连接</span>
        <span class="terminal-list__time">{{ createdText(session) }}</span>
        <button
          type="button"
          class="terminal-list__close"
          title="关闭终端"
          @click.stop="closeTerminal(session)"
        >
          <X :size="12" />
        </button>
      </div>
    </div>

    <button
      v-if="hiddenAgentCount"
      type="button"
      class="terminal-list__hidden"
      title="在 IDE 设置里可以重新显示 Agent 终端"
      @click="openSettings"
    >
      已隐藏 {{ hiddenAgentCount }} 个 Agent 终端 · 显示
    </button>
  </ControlCard>
</template>

<style scoped>
.terminal-list {
  display: flex;
  flex-direction: column;
}

.terminal-list__item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 38px;
  padding: 0 8px 0 10px;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
  transition: background-color 150ms ease;
}

.terminal-list__item:last-child {
  border-bottom: none;
}

.terminal-list__item:hover {
  background: var(--surface-hover);
}

.terminal-list__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.terminal-list__icon {
  display: flex;
  flex-shrink: 0;
  color: var(--text-muted);
}

.terminal-list__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.terminal-list__title {
  overflow: hidden;
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-list__meta {
  overflow: hidden;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.terminal-list__agent {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10px;
  font-weight: 500;
  line-height: 16px;
}

.terminal-list__badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--success-soft);
  color: var(--success);
  font-size: 10px;
  line-height: 16px;
}

.terminal-list__time {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 10px;
}

.terminal-list__close {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.terminal-list__close:hover {
  background: var(--surface-active);
  color: var(--text);
}

.terminal-list__state {
  padding: 20px 12px;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

/* Agent 终端被 IDE 偏好隐藏时的提示条，整行可点，直接打开 IDE 设置 */
.terminal-list__hidden {
  display: block;
  width: 100%;
  padding: 8px 12px;
  border: none;
  border-top: 1px solid var(--border);
  background: transparent;
  color: var(--text-subtle);
  font-size: 11px;
  text-align: center;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.terminal-list__hidden:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.terminal-list__hidden:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .terminal-list__item,
  .terminal-list__hidden {
    transition: none;
  }
}
</style>
