<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Activity,
  AtSign,
  Bot,
  Check,
  CheckCheck,
  FolderKanban,
  ListTodo,
  MessageSquare,
  TrendingUp,
  Wallet,
} from 'lucide-vue-next'
import BoardCard from '../components/board/BoardCard.vue'
import TokenTrendChart from '../components/board/TokenTrendChart.vue'
import RankList from '../components/board/RankList.vue'
import AiChatPanel from '../components/board/AiChatPanel.vue'
import {
  activeProjects,
  agentRanking,
  balance,
  boardTasks,
  inboxItems,
  projectRanking,
  toolRanking,
  type InboxKind,
  type TaskPriority,
} from '../mock/board'
import { formatCount, formatCurrency, formatTokens } from '../utils/number'

const tasks = ref(boardTasks.map((task) => ({ ...task })))
const inbox = ref(inboxItems.map((item) => ({ ...item })))

const openTasks = computed(() => tasks.value.filter((task) => !task.done).length)
const unreadCount = computed(() => inbox.value.filter((item) => item.unread).length)

const usedPercent = computed(() => (balance.used / balance.quota) * 100)

const priorityLabel: Record<TaskPriority, string> = {
  high: '高',
  medium: '中',
  low: '低',
}

const inboxIcons = {
  mention: AtSign,
  todo: ListTodo,
  comment: MessageSquare,
}

function inboxIcon(kind: InboxKind) {
  return inboxIcons[kind]
}

const rankingTabs = [
  { value: 'agent', label: 'Agent' },
  { value: 'project', label: '项目' },
  { value: 'tool', label: '工具' },
] as const

type RankingTab = (typeof rankingTabs)[number]['value']

const rankingTab = ref<RankingTab>('agent')

const rankingItems = computed(() => {
  if (rankingTab.value === 'project') return projectRanking
  if (rankingTab.value === 'tool') return toolRanking
  return agentRanking
})

const rankingFormat = computed(() => (rankingTab.value === 'tool' ? formatCount : undefined))

function toggleTask(id: number) {
  const task = tasks.value.find((item) => item.id === id)
  if (task) task.done = !task.done
}

function markAllRead() {
  inbox.value.forEach((item) => {
    item.unread = false
  })
}
</script>

<template>
  <div class="board">
    <div class="board-grid">
      <div class="board-left">
        <div class="board-left-top">
          <BoardCard class="chart-card" title="Token 使用趋势" :icon="Activity">
            <TokenTrendChart />
          </BoardCard>

          <BoardCard title="当前活跃项目" :icon="FolderKanban">
            <template #actions>
              <span class="card-hint">{{ activeProjects.length }} 个活跃</span>
            </template>
            <div class="projects">
              <article v-for="project in activeProjects" :key="project.id" class="project">
                <div class="project__head">
                  <span class="project__icon"><FolderKanban :size="12" /></span>
                  <span class="project__name" :title="project.name">{{ project.name }}</span>
                  <span class="project__tokens" :title="`近 24 小时 ${formatTokens(project.tokens)} tokens`">
                    {{ formatTokens(project.tokens) }}
                  </span>
                </div>
                <div class="project__meta">
                  <span class="project__branch" :title="project.branch">{{ project.branch }}</span>
                  <span class="project__time">{{ project.updated }}</span>
                  <span class="project__spark" aria-hidden="true">
                    <span
                      v-for="(bar, index) in project.trend"
                      :key="index"
                      :class="{ 'is-last': index === project.trend.length - 1 }"
                      :style="{ height: `${bar}%` }"
                    />
                  </span>
                </div>
                <div class="project__progress">
                  <div class="project__track" aria-hidden="true">
                    <span :style="{ width: `${project.progress}%` }" />
                  </div>
                  <span class="project__percent" :title="`本周进度 ${project.progress}%`">
                    {{ project.progress }}%
                  </span>
                </div>
              </article>
            </div>
          </BoardCard>
        </div>

        <BoardCard class="chat-card" title="AI 助手" :icon="Bot">
          <template #actions>
            <span class="status">
              <span class="status__dot" aria-hidden="true" />
              在线
            </span>
          </template>
          <AiChatPanel />
        </BoardCard>
      </div>

      <div class="board-right">
        <section class="balance">
          <div class="balance__head">
            <span class="balance__label">账户余额</span>
            <span class="balance__icon"><Wallet :size="12" /></span>
          </div>
          <div class="balance__row">
            <p class="balance__amount">{{ formatCurrency(balance.amount) }}</p>
            <span class="balance__quota">额度 {{ formatCurrency(balance.quota) }}</span>
          </div>
          <div class="balance__bar" aria-hidden="true">
            <span :style="{ width: `${usedPercent}%` }" />
          </div>
          <div class="balance__bottom">
            <span>本月 {{ formatCurrency(balance.used) }}</span>
            <span>今日 {{ formatCurrency(balance.todaySpend) }}</span>
            <span>可用 {{ balance.daysLeft }} 天</span>
          </div>
        </section>

        <BoardCard title="任务列表" :icon="ListTodo">
          <template #actions>
            <span class="card-hint">{{ openTasks }} 项未完成</span>
          </template>
          <ul class="tasks">
            <li
              v-for="task in tasks"
              :key="task.id"
              class="task"
              :class="{ 'is-done': task.done }"
            >
              <button
                type="button"
                class="task__check"
                :aria-pressed="task.done"
                :aria-label="task.done ? `标记「${task.title}」为未完成` : `完成「${task.title}」`"
                @click="toggleTask(task.id)"
              >
                <Check v-if="task.done" :size="10" />
              </button>
              <div class="task__body">
                <p class="task__title">{{ task.title }}</p>
                <div class="task__meta">
                  <span>{{ task.project }}</span>
                  <span class="task__due" :class="{ 'is-overdue': task.overdue && !task.done }">
                    {{ task.due }}
                  </span>
                </div>
              </div>
              <span class="task__priority" :class="`is-${task.priority}`">
                {{ priorityLabel[task.priority] }}
              </span>
            </li>
          </ul>
        </BoardCard>

        <BoardCard title="消息待办" :icon="MessageSquare">
          <template #actions>
            <button
              type="button"
              class="card-action"
              :disabled="unreadCount === 0"
              @click="markAllRead"
            >
              <CheckCheck :size="11" />
              全部已读
            </button>
          </template>
          <ul class="inbox">
            <li v-for="item in inbox" :key="item.id">
              <button
                type="button"
                class="inbox__item"
                :class="{ 'is-unread': item.unread }"
                @click="item.unread = false"
              >
                <span class="inbox__icon">
                  <component :is="inboxIcon(item.kind)" :size="12" />
                </span>
                <span class="inbox__main">
                  <span class="inbox__title">{{ item.title }}</span>
                  <span class="inbox__meta">{{ item.source }} · {{ item.time }}</span>
                </span>
                <span v-if="item.unread" class="inbox__dot" aria-label="未读" />
              </button>
            </li>
          </ul>
        </BoardCard>

        <BoardCard class="ranking-card" title="使用排名" :icon="TrendingUp">
          <template #actions>
            <div class="switch" role="group" aria-label="排名类型">
              <button
                v-for="tab in rankingTabs"
                :key="tab.value"
                type="button"
                class="switch__btn"
                :class="{ 'is-active': rankingTab === tab.value }"
                :aria-pressed="rankingTab === tab.value"
                @click="rankingTab = tab.value"
              >
                {{ tab.label }}
              </button>
            </div>
          </template>
          <RankList
            :items="rankingItems"
            :format="rankingFormat"
            :suffix="rankingTab === 'tool' ? '次' : undefined"
          />
        </BoardCard>
      </div>
    </div>
  </div>
</template>

<style scoped>
.board {
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
  height: 100%;
  padding: 12px;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: none;
}

.board::-webkit-scrollbar {
  display: none;
}

/* 主区域：左 = 趋势 + 项目 + 对话，右 = 余额 + 任务 + 消息 + 排名 */
.board-grid {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr) clamp(340px, 26vw, 460px);
  gap: 10px;
  min-height: 0;
}

.board-left {
  display: grid;
  grid-template-rows: minmax(0, 3fr) minmax(0, 7fr);
  gap: 10px;
  min-height: 0;
  min-width: 0;
}

.board-left-top {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
  gap: 10px;
  min-height: 0;
  min-width: 0;
}

.chart-card {
  min-height: 0;
  min-width: 0;
}

.chat-card {
  min-width: 0;
  min-height: 0;
}

.board-right {
  display: grid;
  grid-template-rows: auto minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
  min-height: 0;
  min-width: 0;
}

.ranking-card {
  min-width: 0;
}

/* 余额 */
.balance {
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  border: 1px solid var(--accent);
  border-radius: 4px;
  background: var(--accent-soft);
  color: var(--text);
}

.balance__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.balance__label {
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.balance__icon {
  display: flex;
  color: var(--accent);
}

.balance__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
}

.balance__amount {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
}

.balance__quota {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.balance__bar {
  height: 4px;
  margin-top: 9px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--accent);
}

.balance__bar span {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--accent);
}

.balance__bottom {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 7px;
  color: var(--text-muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

/* 通用小元素 */
.card-hint {
  color: var(--text-subtle);
  font-size: 10px;
  white-space: nowrap;
}

.card-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 5px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 10px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.card-action:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.card-action:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.card-action:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-muted);
  font-size: 10px;
  white-space: nowrap;
}

.status__dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent);
}

.switch {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: 4px;
  background: var(--bg);
}

.switch__btn {
  height: 20px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 10px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.switch__btn:hover {
  color: var(--text);
}

.switch__btn.is-active {
  background: var(--surface-active);
  color: var(--text);
}

.switch__btn:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

/* 活跃项目 */
.projects {
  display: grid;
  grid-auto-rows: minmax(0, 1fr);
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  height: 100%;
  min-height: 0;
}

.project {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-height: 0;
  padding: 10px 11px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  transition: background-color 150ms ease;
}

.project:hover {
  background: var(--surface-hover);
}

.project__head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.project__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  background: var(--bg);
  color: var(--text-muted);
  transition: background-color 150ms ease;
}

.project:hover .project__icon {
  background: var(--surface-hover);
}

.project__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project__tokens {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 10px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.project__meta {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.project__branch {
  flex-shrink: 1;
  min-width: 0;
  max-width: 62%;
  overflow: hidden;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--bg);
  color: var(--text-muted);
  font-size: 9px;
  line-height: 1.6;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.project:hover .project__branch {
  background: var(--surface-hover);
}

.project__time {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 9px;
  white-space: nowrap;
}

.project__spark {
  display: flex;
  flex-shrink: 0;
  align-items: flex-end;
  gap: 2px;
  height: 13px;
  margin-left: auto;
}

.project__spark span {
  display: block;
  width: 3px;
  border-radius: 1px;
  background: var(--surface-active);
}

.project__spark span.is-last {
  background: var(--accent);
}

.project__progress {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: auto;
  padding-top: 4px;
}

.project__track {
  flex: 1;
  height: 3px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--surface-hover);
}

.project__track span {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--text-subtle);
}

.project__percent {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

/* 任务 */
.tasks {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: none;
}

.tasks::-webkit-scrollbar {
  display: none;
}

.task {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  padding: 4px 6px;
  border-radius: 4px;
  transition: background-color 150ms ease;
}

.task:hover {
  background: var(--surface-hover);
}

.task__check {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  margin-top: 3px;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--surface);
  color: var(--solid-text);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.task__check:hover {
  border-color: var(--border-strong);
}

.task.is-done .task__check {
  border-color: var(--solid-bg);
  background: var(--solid-bg);
}

.task__check:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}

.task__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.task__title {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task.is-done .task__title {
  color: var(--text-subtle);
  text-decoration: line-through;
}

.task__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--text-subtle);
  font-size: 10px;
  line-height: 1.4;
}

.task__meta > span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task__due {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.task__due.is-overdue {
  color: var(--danger);
}

.task__priority {
  flex-shrink: 0;
  margin-top: 1px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--bg);
  color: var(--text-muted);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.6;
}

.task__priority.is-high {
  background: var(--danger-soft);
  color: var(--danger);
}

/* 消息待办 */
.inbox {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  scrollbar-width: none;
}

.inbox::-webkit-scrollbar {
  display: none;
}

.inbox__item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 5px 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.inbox__item:hover {
  background: var(--surface-hover);
}

.inbox__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.inbox__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-top: 1px;
  border-radius: 4px;
  background: var(--bg);
  color: var(--text-muted);
}

.inbox__item.is-unread .inbox__icon {
  background: var(--surface-hover);
  color: var(--text);
}

.inbox__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.inbox__title {
  overflow: hidden;
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.inbox__item.is-unread .inbox__title {
  color: var(--text);
  font-weight: 500;
}

.inbox__meta {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 10px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.inbox__dot {
  flex-shrink: 0;
  width: 5px;
  height: 5px;
  margin-top: 7px;
  border-radius: 50%;
  background: var(--danger);
}

@media (max-height: 800px) {
  .project__time {
    display: none;
  }

  .project {
    padding: 7px 9px;
  }
}

@media (max-width: 860px) {
  .board {
    overflow-y: auto;
  }

  .board-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .board-left {
    grid-template-rows: auto 420px;
  }

  .board-left-top {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 320px auto;
  }

  .board-right {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: auto 320px 320px auto;
  }

  .balance {
    grid-column: 1 / -1;
  }

  .ranking-card {
    grid-column: 1 / -1;
    height: 220px;
  }
}

@media (max-width: 560px) {
  .board {
    padding: 10px;
  }

  .board-left {
    grid-template-rows: auto 380px;
  }

  .board-left-top {
    grid-template-rows: 280px auto;
  }

  .board-right {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 300px 300px 220px;
  }

  .balance,
  .ranking-card {
    grid-column: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .project,
  .task,
  .task__check,
  .inbox__item,
  .card-action,
  .switch__btn {
    transition: none;
  }
}
</style>
