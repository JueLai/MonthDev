<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { FilePlus, FolderPlus } from 'lucide-vue-next'
import type { EntryDialogMode } from '../../stores/editor'

const props = withDefaults(
  defineProps<{
    depth: number
    mode: EntryDialogMode
    initialName: string
    busy?: boolean
  }>(),
  {
    depth: 0,
    initialName: '',
    busy: false,
  },
)

const emit = defineEmits<{
  (e: 'submit', name: string): void
  (e: 'cancel'): void
}>()

const name = ref(props.initialName)
const error = ref('')
const submitting = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)

const icon = computed(() => {
  if (props.mode === 'create-file') return FilePlus
  if (props.mode === 'create-directory') return FolderPlus
  return null
})

let closedByEscape = false

function focusInput(select = true) {
  const input = inputRef.value
  if (!input) return
  input.focus()
  if (!select) {
    const end = name.value.length
    input.setSelectionRange(end, end)
    return
  }
  if (props.mode === 'rename') {
    const dot = name.value.lastIndexOf('.')
    if (dot > 0) input.setSelectionRange(0, dot)
    else input.select()
  } else {
    input.select()
  }
}

watch(
  () => props.initialName,
  (value) => {
    name.value = value
    error.value = ''
    submitting.value = false
    nextTick(focusInput)
  },
)

watch(
  () => props.busy,
  (busy) => {
    if (busy) return
    submitting.value = false
    nextTick(focusInput)
  },
)

onMounted(() => nextTick(focusInput))

function submit(): boolean {
  if (submitting.value || props.busy) return false
  const value = name.value.trim()
  if (!value) {
    error.value = '名称不能为空'
    return false
  }
  if (value === '.' || value === '..') {
    error.value = '名称无效'
    return false
  }
  if (/[\\/:*?"<>|]/.test(value)) {
    error.value = '名称不能包含 \\ / : * ? " < > |'
    return false
  }
  error.value = ''
  submitting.value = true
  emit('submit', value)
  return true
}

function cancel() {
  if (submitting.value) return
  emit('cancel')
}

function onEnter(event: KeyboardEvent) {
  // 中文输入法正在组词时，回车用于确认候选词，不提交
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  submit()
}

function onEscape(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  closedByEscape = true
  cancel()
}

function onBlur() {
  if (props.busy || submitting.value || closedByEscape) return
  // 重命名失焦仍是取消；新建（文件 / 文件夹）失焦按当前输入直接创建，
  // 名字已经改好了却因为点到旁边而丢文件，是最恼人的一点
  if (props.mode === 'rename') {
    cancel()
    return
  }
  if (!name.value.trim()) {
    emit('cancel')
    return
  }
  if (!submit()) {
    // 名称不合法：错误提示已经显示在输入框下方，把焦点拿回来让用户接着改
    void nextTick(() => focusInput(false))
  }
}
</script>

<template>
  <div class="inline" :style="{ paddingLeft: `${8 + depth * 13}px` }">
    <span class="inline__icon">
      <component :is="icon" v-if="icon" :size="13" />
      <span v-else class="inline__dot" />
    </span>
    <div class="inline__body">
      <input
        ref="inputRef"
        v-model="name"
        class="inline__input"
        :class="{ 'is-error': Boolean(error) }"
        :disabled="busy || submitting"
        spellcheck="false"
        @keydown.enter="onEnter"
        @keydown.esc="onEscape"
        @blur="onBlur"
      />
      <span v-if="error" class="inline__error">{{ error }}</span>
    </div>
  </div>
</template>

<style scoped>
.inline {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  padding: 3px 8px;
}

.inline__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 22px;
  flex-shrink: 0;
  color: var(--text-muted);
}

.inline__dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: rgba(178, 206, 120, 0.3);
}

.inline__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.inline__input {
  width: 100%;
  height: 22px;
  box-sizing: border-box;
  padding: 0 5px;
  border: 1px solid var(--border-strong);
  border-radius: 3px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13.5px;
  line-height: 1.5;
  outline: none;
}

.inline__input:focus {
  border-color: var(--accent);
}

.inline__input.is-error {
  border-color: var(--danger);
}

.inline__input:disabled {
  background: var(--surface-muted);
  color: var(--text-disabled);
}

.inline__error {
  padding-left: 1px;
  color: var(--danger);
  font-size: 11px;
  line-height: 1.4;
}
</style>
