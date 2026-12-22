<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'

const props = withDefaults(
  defineProps<{
    visible: boolean
    /** 打开时的默认名称 */
    initial?: string
    /** 已存在的样例名：同名会直接覆盖更新 */
    existing?: string[]
    /** 当前请求体的类型与大小，作为说明文案 */
    bodyType?: string
    bodySize?: number
  }>(),
  {
    initial: '',
    existing: () => [],
    bodyType: 'JSON',
    bodySize: 0,
  },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'save', name: string): void
}>()

const name = ref('')
const error = ref('')
const inputRef = ref<InstanceType<typeof UiInput> | null>(null)

watch(
  () => props.visible,
  async (open) => {
    if (!open) return
    name.value = props.initial
    error.value = ''
    await nextTick()
    inputRef.value?.$el?.focus?.()
    inputRef.value?.$el?.select?.()
  },
)

/** 同名样例会被覆盖，提前告诉用户，避免以为是新建了一份 */
const overwrite = ref(false)
watch(name, (value) => {
  const text = value.trim().toLowerCase()
  overwrite.value = Boolean(text) && props.existing.some((item) => item.toLowerCase() === text)
  error.value = ''
})

function close() {
  emit('update:visible', false)
}

function submit() {
  const value = name.value.trim()
  if (!value) {
    error.value = '请先填写样例名称'
    return
  }
  error.value = ''
  emit('save', value)
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="保存为测试样例"
    :width="420"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="apitest-dialog example-dialog">
      <p class="example-dialog__hint">
        把当前请求体（{{ bodyType }}，{{ bodySize }} 字符）存成样例，以后点一下就能套用。
      </p>
      <label class="example-dialog__field">
        <span class="example-dialog__label">样例名称</span>
        <UiInput
          ref="inputRef"
          v-model="name"
          placeholder="例如：创建用户 - 成功"
          @keyup.enter="submit"
        />
      </label>
      <p v-if="error" class="example-dialog__error">{{ error }}</p>
      <p v-else-if="overwrite" class="example-dialog__note">已有同名样例，保存会覆盖它的内容。</p>
    </div>

    <template #actions>
      <UiButton @click="close">取消</UiButton>
      <UiButton variant="primary" @click="submit">{{ overwrite ? '覆盖' : '保存' }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.example-dialog {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.example-dialog__hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.6;
}

.example-dialog__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.example-dialog__label {
  color: var(--text-muted);
  font-size: 12px;
}

.example-dialog__error {
  margin: -6px 0 0;
  color: var(--danger);
  font-size: 12px;
}

.example-dialog__note {
  margin: -6px 0 0;
  color: var(--text-subtle);
  font-size: 12px;
}

/* 输入框：填充块 + 小圆角，不描边 */
.example-dialog :deep(.ui-input) {
  height: 32px;
  border-color: transparent;
  border-radius: 4px;
  background: var(--surface-muted);
  font-size: 13px;
}

.example-dialog :deep(.ui-input:hover) {
  background: var(--surface-hover);
}

.example-dialog :deep(.ui-input:focus) {
  border-color: transparent;
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

/* 按钮：圆角靠底色，不描边 */
.example-dialog :deep(.ui-button) {
  border-color: transparent;
  border-radius: 4px;
}

.example-dialog :deep(.ui-button--secondary) {
  background: transparent;
  color: var(--text-muted);
}

.example-dialog :deep(.ui-button--secondary:hover:not(:disabled)) {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
