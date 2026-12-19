<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, FileDiff, GitCommitHorizontal, Minus, Plus, Undo2, X } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import type { ChangeKind, GitChange } from '../../api/git'

const props = withDefaults(
  defineProps<{
    changes: GitChange[]
    staged: GitChange[]
    unstaged: GitChange[]
    loading?: boolean
    busy?: string
  }>(),
  {
    loading: false,
    busy: '',
  },
)

const title = defineModel<string>('title', { default: '' })
const body = defineModel<string>('body', { default: '' })

const emit = defineEmits<{
  (e: 'stage', paths: string[]): void
  (e: 'unstage', paths: string[]): void
  (e: 'discard', paths: string[]): void
  (e: 'commit'): void
  (e: 'select', change: GitChange): void
}>()

const STATUS: Record<ChangeKind, { label: string; className: string }> = {
  modified: { label: 'M', className: 'is-modified' },
  added: { label: 'A', className: 'is-added' },
  deleted: { label: 'D', className: 'is-deleted' },
  renamed: { label: 'R', className: 'is-renamed' },
  copied: { label: 'C', className: 'is-renamed' },
  untracked: { label: 'U', className: 'is-untracked' },
  conflict: { label: '!', className: 'is-conflict' },
}

const committing = computed(() => props.busy === 'commit')
const locked = computed(() => Boolean(props.busy))
const totals = computed(() =>
  props.changes.reduce(
    (sum, change) => ({
      additions: sum.additions + change.additions,
      deletions: sum.deletions + change.deletions,
    }),
    { additions: 0, deletions: 0 },
  ),
)
const canCommit = computed(
  () => props.staged.length > 0 && Boolean(title.value.trim()) && !locked.value,
)

function splitPath(path: string) {
  const cut = path.lastIndexOf('/')
  return cut === -1
    ? { dir: '', name: path }
    : { dir: path.slice(0, cut + 1), name: path.slice(cut + 1) }
}

function titleOf(change: GitChange) {
  return change.kind === 'renamed' ? `${change.orig_path} → ${change.path}` : change.path
}

function stageAll() {
  emit(
    'stage',
    props.unstaged.filter((change) => change.kind !== 'conflict').map((change) => change.path),
  )
}

function unstageAll() {
  emit('unstage', props.staged.map((change) => change.path))
}

const discardOpen = ref(false)
const discardPaths = ref<string[]>([])
const discardMessage = ref('')

function askDiscard(paths: string[], message: string) {
  discardPaths.value = paths
  discardMessage.value = message
  discardOpen.value = true
}

function runDiscard() {
  const paths = discardPaths.value
  discardOpen.value = false
  discardPaths.value = []
  if (paths.length) emit('discard', paths)
}

function confirmDiscard(change: GitChange) {
  askDiscard(
    [change.path],
    change.kind === 'untracked'
      ? `放弃新增文件「${change.path}」？该文件将被删除。`
      : `放弃对「${change.path}」的修改？未提交的内容将丢失。`,
  )
}

function discardAll() {
  const targets = props.changes
    .filter((change) => change.kind !== 'conflict')
    .map((change) => change.path)
  if (!targets.length) return
  askDiscard(
    targets,
    `放弃全部 ${targets.length} 个文件的更改？未提交的内容将丢失，新增文件会被删除。`,
  )
}

function submit() {
  if (canCommit.value) emit('commit')
}
</script>

<template>
  <section class="changes">
    <header class="changes__head">
      <span class="changes__title">
        <FileDiff :size="13" />
        变更
      </span>
      <span class="changes__count">{{ changes.length }}</span>
      <div class="changes__aside">
        <span v-if="changes.length" class="changes__totals" title="本次变更的新增 / 删除行数">
          <span class="is-add">+{{ totals.additions }}</span>
          <span class="is-del">-{{ totals.deletions }}</span>
        </span>
        <button
          v-if="changes.length"
          type="button"
          class="changes__link is-danger"
          :disabled="locked"
          @click="discardAll"
        >
          <X :size="12" />
          放弃全部
        </button>
        <button
          v-if="unstaged.length"
          type="button"
          class="changes__link"
          :disabled="locked"
          @click="stageAll"
        >
          <Check :size="12" />
          全部暂存
        </button>
      </div>
    </header>

    <div class="changes__list">
      <div v-if="loading && !changes.length" class="changes__hint">加载中…</div>
      <div v-else-if="!changes.length" class="changes__empty">
        <Check :size="14" />
        工作区是干净的
      </div>

      <template v-if="staged.length">
        <div class="changes__group">
          <span>已暂存</span>
          <span>{{ staged.length }}</span>
          <button type="button" :disabled="locked" @click="unstageAll">全部取消</button>
        </div>
        <div
          v-for="change in staged"
          :key="change.path"
          class="change"
          role="button"
          tabindex="0"
          :title="titleOf(change)"
          @click="emit('select', change)"
          @keydown.enter="emit('select', change)"
        >
          <span class="change__status" :class="STATUS[change.kind].className">
            {{ STATUS[change.kind].label }}
          </span>
          <span class="change__path"><span class="change__dir">{{ splitPath(change.path).dir }}</span>{{ splitPath(change.path).name }}</span>
          <span v-if="change.additions || change.deletions" class="change__stats">
            <span class="is-add">+{{ change.additions }}</span>
            <span class="is-del">-{{ change.deletions }}</span>
          </span>
          <span class="change__actions">
            <button
              type="button"
              class="change__action"
              title="取消暂存"
              aria-label="取消暂存"
              :disabled="locked"
              @click.stop="emit('unstage', [change.path])"
            >
              <Minus :size="13" />
            </button>
          </span>
        </div>
      </template>

      <template v-if="unstaged.length">
        <div class="changes__group">
          <span>未暂存</span>
          <span>{{ unstaged.length }}</span>
        </div>
        <div
          v-for="change in unstaged"
          :key="change.path"
          class="change"
          role="button"
          tabindex="0"
          :title="titleOf(change)"
          @click="emit('select', change)"
          @keydown.enter="emit('select', change)"
        >
          <span class="change__status" :class="STATUS[change.kind].className">
            {{ STATUS[change.kind].label }}
          </span>
          <span class="change__path"><span class="change__dir">{{ splitPath(change.path).dir }}</span>{{ splitPath(change.path).name }}</span>
          <span v-if="change.additions || change.deletions" class="change__stats">
            <span class="is-add">+{{ change.additions }}</span>
            <span class="is-del">-{{ change.deletions }}</span>
          </span>
          <span class="change__actions">
            <button
              type="button"
              class="change__action is-danger"
              title="放弃更改"
              aria-label="放弃更改"
              :disabled="locked || change.kind === 'conflict'"
              @click.stop="confirmDiscard(change)"
            >
              <Undo2 :size="13" />
            </button>
            <button
              v-if="change.kind !== 'conflict'"
              type="button"
              class="change__action"
              title="暂存"
              aria-label="暂存"
              :disabled="locked"
              @click.stop="emit('stage', [change.path])"
            >
              <Plus :size="13" />
            </button>
          </span>
        </div>
      </template>
    </div>

    <footer class="changes__commit">
      <div class="changes__fields">
        <input
          v-model="title"
          class="changes__title-input"
          type="text"
          placeholder="提交标题，如 feat: 新增登录页"
          :disabled="committing"
          @keydown.ctrl.enter.prevent="submit"
          @keydown.meta.enter.prevent="submit"
        />
        <textarea
          v-model="body"
          class="changes__input"
          rows="3"
          placeholder="详细说明（可选），支持 Markdown，Ctrl + Enter 提交"
          :disabled="committing"
          @keydown.ctrl.enter.prevent="submit"
          @keydown.meta.enter.prevent="submit"
        />
      </div>
      <div class="changes__foot">
        <span class="changes__summary">
          {{ staged.length ? `${staged.length} 个文件待提交` : '暂无已暂存文件' }}
        </span>
        <UiButton variant="primary" size="sm" :disabled="!canCommit" :loading="committing" @click="submit">
          <GitCommitHorizontal v-if="!committing" :size="13" />
          提交
        </UiButton>
      </div>
    </footer>

    <UiConfirmDialog
      v-model:visible="discardOpen"
      title="放弃更改"
      confirm-text="放弃"
      danger
      @confirm="runDiscard"
    >
      {{ discardMessage }}
    </UiConfirmDialog>
  </section>
</template>

<style scoped>
.changes {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.changes__head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  padding: 12px 12px 8px;
}

.changes__title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.changes__title svg {
  color: var(--text-subtle);
}

.changes__count {
  color: var(--text-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.changes__totals {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.changes__aside {
  display: flex;
  align-items: center;
  gap: 0;
  margin-left: auto;
}

.is-add {
  color: var(--success);
}

.is-del {
  color: var(--danger);
}

.changes__link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  height: 22px;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--info);
  font-family: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.changes__link:hover:not(:disabled) {
  background: var(--accent-soft);
}

.changes__link.is-danger {
  color: var(--danger);
}

.changes__link.is-danger:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.changes__link.is-danger:disabled {
  color: var(--text-disabled);
}

.changes__link:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.changes__link:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.changes__list {
  flex: 1;
  min-height: 72px;
  overflow-y: auto;
  padding: 0 6px 6px;
}

.changes__hint,
.changes__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 72px;
  color: var(--text-subtle);
  font-size: 12px;
}

.changes__group {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 6px 6px 3px;
  color: var(--text-subtle);
  font-size: 11px;
  font-weight: 500;
}

.changes__group span:nth-child(2) {
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.changes__group button {
  margin-left: auto;
  height: 20px;
  padding: 0 6px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--info);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.changes__group button:hover:not(:disabled) {
  background: var(--accent-soft);
}

.changes__group button:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.change {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 26px;
  padding: 0 4px 0 6px;
  border-radius: 4px;
  cursor: pointer;
}

.change:hover,
.change:focus-visible {
  background: var(--surface-muted);
}

.change:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.change__status {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  flex-shrink: 0;
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
}

.is-modified {
  color: var(--warning);
}

.is-added {
  color: var(--success);
}

.is-deleted {
  color: var(--danger);
}

.is-renamed {
  color: var(--info);
}

.is-untracked {
  color: var(--text-muted);
}

.is-conflict {
  color: var(--cat-purple);
}

.change__path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.change__dir {
  color: var(--text-subtle);
}

.change__stats {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.change__actions {
  display: flex;
  flex-shrink: 0;
  gap: 1px;
}

.change__action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.change__action:hover:not(:disabled) {
  background: var(--border);
  color: var(--text);
}

.change__action.is-danger:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.change__action:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.change__action:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.changes__commit {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex-shrink: 0;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--border);
}

.changes__fields {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.changes__title-input {
  width: 100%;
  height: 30px;
  box-sizing: border-box;
  padding: 0 9px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  transition:
    border-color 150ms ease,
    background-color 150ms ease;
}

.changes__input {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 9px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  resize: none;
  transition:
    border-color 150ms ease,
    background-color 150ms ease;
}

.changes__title-input::placeholder,
.changes__input::placeholder {
  color: var(--text-subtle);
  font-weight: 400;
}

.changes__title-input:hover:not(:disabled),
.changes__input:hover:not(:disabled) {
  border-color: var(--border-strong);
}

.changes__title-input:focus,
.changes__input:focus {
  outline: none;
  border-color: var(--accent);
  background: var(--surface);
}

.changes__title-input:disabled,
.changes__input:disabled {
  background: var(--surface-muted);
}

.changes__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.changes__summary {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .changes__title-input,
  .changes__input {
    transition: none;
  }
}
</style>
