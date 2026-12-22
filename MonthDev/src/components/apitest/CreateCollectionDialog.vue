<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'

const props = withDefaults(
  defineProps<{
    visible: boolean
    creating?: boolean
    existing?: string[]
  }>(),
  {
    creating: false,
    existing: () => [],
  },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'create', name: string): void
}>()

const name = ref('')
const error = ref('')
const inputRef = ref<InstanceType<typeof UiInput> | null>(null)

watch(
  () => props.visible,
  async (open) => {
    if (!open) return
    name.value = ''
    error.value = ''
    await nextTick()
    inputRef.value?.$el?.focus?.()
  },
)

function close() {
  emit('update:visible', false)
}

function submit() {
  const value = name.value.trim()
  if (!value) {
    error.value = '请先填写集合名称'
    return
  }
  if (props.existing.some((item) => item.toLowerCase() === value.toLowerCase())) {
    error.value = '已经有同名集合了'
    return
  }
  error.value = ''
  emit('create', value)
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="新建集合"
    :width="420"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="apitest-dialog create">
      <p class="create__hint">
        一个集合对应一组接口：里面的请求、变量和鉴权配置一起保存，也可以一键运行全部请求。
      </p>
      <label class="create__field">
        <span class="create__label">集合名称</span>
        <UiInput
          ref="inputRef"
          v-model="name"
          placeholder="例如：用户中心接口"
          @update:model-value="error = ''"
          @keyup.enter="submit"
        />
      </label>
      <p v-if="error" class="create__error">{{ error }}</p>
    </div>

    <template #actions>
      <UiButton @click="close">取消</UiButton>
      <UiButton variant="primary" :loading="creating" @click="submit">创建</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.create {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.create__hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.6;
}

.create__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.create__label {
  color: var(--text-muted);
  font-size: 12px;
}

.create__error {
  margin: -6px 0 0;
  color: var(--danger);
  font-size: 12px;
}

/* 输入框：填充块 + 小圆角，不描边 */
.create :deep(.ui-input) {
  height: 32px;
  border-color: transparent;
  border-radius: 4px;
  background: var(--surface-muted);
  font-size: 13px;
}

.create :deep(.ui-input:hover) {
  background: var(--surface-hover);
}

.create :deep(.ui-input:focus) {
  border-color: transparent;
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

/* 按钮：圆角靠底色，不描边 */
.create :deep(.ui-button) {
  border-color: transparent;
  border-radius: 4px;
}

.create :deep(.ui-button--secondary) {
  background: transparent;
  color: var(--text-muted);
}

.create :deep(.ui-button--secondary:hover:not(:disabled)) {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
