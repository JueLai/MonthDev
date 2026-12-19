<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Check, Cloud, GitBranch, Plus, Trash2 } from 'lucide-vue-next'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import type { BranchList, GitBranch as GitBranchData, GitRemote } from '../../api/git'

const props = withDefaults(
  defineProps<{
    branches: BranchList | null
    remotes?: GitRemote[]
    activeRemote?: string
    loading?: boolean
    busy?: boolean
  }>(),
  {
    remotes: () => [],
    activeRemote: '',
    loading: false,
    busy: false,
  },
)

const emit = defineEmits<{
  (e: 'checkout', branch: string): void
  (e: 'create', payload: { name: string; remote: string }): void
  (e: 'delete', name: string): void
  (e: 'delete-remote', payload: { remote: string; branch: string }): void
}>()

const name = ref('')
const creating = ref(false)
const pushRemote = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)

const locals = computed(() => props.branches?.local ?? [])
const remotes = computed(() => props.branches?.remote ?? [])
const current = computed(() => props.branches?.current ?? '')
const pushRemoteName = computed(() => props.activeRemote || props.remotes[0]?.name || '')

function openCreate() {
  creating.value = true
  name.value = ''
  pushRemote.value = false
  nextTick(() => inputRef.value?.focus())
}

function cancel() {
  creating.value = false
  name.value = ''
  pushRemote.value = false
}

function submit() {
  const value = name.value.trim()
  if (!value) return
  emit('create', {
    name: value,
    remote: pushRemote.value ? pushRemoteName.value : '',
  })
  cancel()
}

function isDisabled(branch: GitBranchData) {
  return branch.name === current.value || props.busy
}

function checkout(branch: GitBranchData) {
  if (isDisabled(branch)) return
  emit('checkout', branch.name)
}

const pendingConfirm = ref<{ message: string; run: () => void } | null>(null)
const confirmOpen = computed({
  get: () => pendingConfirm.value !== null,
  set: (value: boolean) => {
    if (!value) pendingConfirm.value = null
  },
})
const confirmMessage = computed(() => pendingConfirm.value?.message ?? '')

function runConfirm() {
  const pending = pendingConfirm.value
  pendingConfirm.value = null
  pending?.run()
}

function confirmDelete(branch: GitBranchData) {
  if (props.busy) return
  const warning =
    branch.ahead > 0
      ? `分支「${branch.name}」有 ${branch.ahead} 个未推送提交，删除后可能无法找回。确定删除？`
      : `确定删除本地分支「${branch.name}」吗？该操作不可撤销。`
  pendingConfirm.value = { message: warning, run: () => emit('delete', branch.name) }
}

function confirmDeleteRemote(branch: GitBranchData) {
  if (props.busy) return
  const cut = branch.name.indexOf('/')
  const remote = cut > 0 ? branch.name.slice(0, cut) : branch.name
  const name = cut > 0 ? branch.name.slice(cut + 1) : branch.name
  const warning = `确定删除远程分支「${remote}/${name}」吗？删除前会先校验远端是否存在，删除后不可撤销。`
  pendingConfirm.value = {
    message: warning,
    run: () => emit('delete-remote', { remote, branch: name }),
  }
}
</script>

<template>
  <section class="panel">
    <header class="panel__head">
      <span class="panel__title">本地分支</span>
      <span class="panel__count">{{ locals.length }}</span>
      <button
        type="button"
        class="panel__action"
        title="新建本地分支"
        aria-label="新建本地分支"
        @click="openCreate"
      >
        <Plus :size="14" />
      </button>
    </header>

    <form v-if="creating" class="branch-create" @submit.prevent="submit">
      <input
        ref="inputRef"
        v-model="name"
        class="branch-create__input"
        type="text"
        placeholder="新分支名称"
        @keydown.esc.prevent="cancel"
      />
      <button type="submit" class="branch-create__submit" :disabled="!name.trim()">
        创建
      </button>
      <label v-if="pushRemoteName" class="branch-create__remote">
        <input v-model="pushRemote" type="checkbox" />
        <span>同时推送到 {{ pushRemoteName }}</span>
      </label>
    </form>

    <div class="panel__list">
      <div v-if="loading && !locals.length" class="panel__hint">加载中</div>
      <div v-else-if="!locals.length" class="panel__hint">暂无分支</div>
      <div
        v-for="branch in locals"
        :key="branch.name"
        class="branch-row"
        :class="{ 'is-current': branch.name === current, 'is-disabled': isDisabled(branch) }"
        :title="branch.name"
        role="button"
        tabindex="0"
        :aria-disabled="isDisabled(branch)"
        @click="checkout(branch)"
        @keydown.enter="checkout(branch)"
      >
        <span class="branch-row__icon">
          <Check v-if="branch.name === current" :size="12" />
          <GitBranch v-else :size="12" />
        </span>
        <span class="branch-row__name">{{ branch.name }}</span>
        <span v-if="!branch.has_commit" class="branch-row__badge">未提交</span>
        <span v-else-if="branch.ahead || branch.behind" class="branch-row__track">
          <span v-if="branch.ahead">↑{{ branch.ahead }}</span>
          <span v-if="branch.behind">↓{{ branch.behind }}</span>
        </span>
        <button
          v-if="branch.name !== current"
          type="button"
          class="branch-row__delete"
          title="删除本地分支"
          aria-label="删除本地分支"
          :disabled="busy"
          @click.stop="confirmDelete(branch)"
        >
          <Trash2 :size="12" />
        </button>
      </div>

      <template v-if="remotes.length">
        <div class="branch-group">
          <span>远程分支</span>
          <span>{{ remotes.length }}</span>
        </div>
        <div
          v-for="branch in remotes"
          :key="branch.name"
          class="branch-row is-static"
          :title="branch.name"
        >
          <span class="branch-row__icon">
            <Cloud :size="12" />
          </span>
          <span class="branch-row__name">{{ branch.name }}</span>
          <button
            type="button"
            class="branch-row__delete"
            title="删除远程分支"
            aria-label="删除远程分支"
            :disabled="busy"
            @click.stop="confirmDeleteRemote(branch)"
          >
            <Trash2 :size="12" />
          </button>
        </div>
      </template>
    </div>

    <UiConfirmDialog
      v-model:visible="confirmOpen"
      title="删除分支"
      confirm-text="删除"
      danger
      @confirm="runConfirm"
    >
      {{ confirmMessage }}
    </UiConfirmDialog>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.panel__head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  margin-bottom: 8px;
}

.panel__title {
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.panel__count {
  color: var(--text-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.panel__action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-left: auto;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.panel__action:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.panel__action:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.panel__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.panel__hint {
  padding: 2px 6px 4px;
  color: var(--text-subtle);
  font-size: 12px;
}

.branch-group {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 6px;
  padding: 4px 6px 2px;
  color: var(--text-subtle);
  font-size: 11px;
  font-weight: 500;
}

.branch-group span:nth-child(2) {
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.branch-create {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  flex-shrink: 0;
  margin-bottom: 8px;
}

.branch-create__remote {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 2px 2px 0;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}

.branch-create__remote input {
  width: 12px;
  height: 12px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}

.branch-create__input {
  flex: 1;
  min-width: 0;
  height: 30px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
}

.branch-create__input::placeholder {
  color: var(--text-subtle);
}

.branch-create__input:focus {
  outline: none;
  border-color: var(--accent);
}

.branch-create__submit {
  flex-shrink: 0;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--solid-bg);
  border-radius: 4px;
  background: var(--solid-bg);
  color: var(--solid-text);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}

.branch-create__submit:disabled {
  opacity: 0.35;
  cursor: default;
}

.branch-row {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-height: 30px;
  box-sizing: border-box;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13.5px;
  text-align: left;
  cursor: pointer;
  user-select: none;
}

.branch-row:hover:not(.is-disabled) {
  background: var(--surface-muted);
}

.branch-row.is-current {
  background: var(--surface-hover);
  color: var(--text);
  font-weight: 500;
  cursor: default;
}

.branch-row.is-disabled {
  cursor: default;
}

.branch-row.is-static {
  cursor: default;
}

.branch-row.is-static:hover {
  background: transparent;
}

.branch-row.is-static .branch-row__icon {
  color: var(--text-disabled);
}

.branch-row:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.branch-row__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  flex-shrink: 0;
  color: var(--text-subtle);
}

.branch-row.is-current .branch-row__icon {
  color: var(--accent);
}

.branch-row__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.branch-row__badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-size: 10px;
  line-height: 16px;
  font-weight: 400;
}

.branch-row__track {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.branch-row__delete {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  opacity: 0;
  transition:
    opacity 120ms ease,
    background-color 120ms ease,
    color 120ms ease;
}

.branch-row:hover .branch-row__delete,
.branch-row:focus-within .branch-row__delete {
  opacity: 1;
}

.branch-row__delete:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.branch-row__delete:disabled {
  cursor: default;
  opacity: 0.4;
}

.branch-row__delete:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .branch-row__delete {
    transition: none;
  }
}
</style>
