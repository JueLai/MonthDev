<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Folder, FolderPlus } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import { useNavStore } from '../../stores/nav'
import type { NavFolder } from '../../stores/nav'

const props = withDefaults(
  defineProps<{
    visible: boolean
    /** 传入表示重命名，null 表示新建 */
    folder?: NavFolder | null
  }>(),
  { folder: null },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  /** 校验通过后提交（新建时可能复用同名文件夹，由父级 toast 提示） */
  (e: 'submit', name: string): void
}>()

const nav = useNavStore()
const name = ref('')
const error = ref('')

const MAX_NAME = 20

const editing = computed(() => !!props.folder)

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    error.value = ''
    name.value = props.folder?.name ?? ''
  },
)

function close(): void {
  emit('update:visible', false)
}

function submit(): void {
  const value = name.value.trim().slice(0, MAX_NAME)
  if (!value) {
    error.value = '请输入文件夹名称'
    return
  }
  // 重命名时不能和其他文件夹重名；新建时同名则直接复用已有文件夹
  const duplicated = nav.folders.some(
    (item) => item.name === value && item.id !== props.folder?.id,
  )
  if (duplicated && props.folder) {
    error.value = '已有同名文件夹'
    return
  }
  emit('submit', value)
  close()
}
</script>

<template>
  <UiDialog
    :visible="visible"
    :title="editing ? '重命名文件夹' : '新建文件夹'"
    :icon="editing ? Folder : FolderPlus"
    :width="360"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="nav-folder-name">
      <label class="nav-folder-name__field">
        <span class="nav-folder-name__label">文件夹名称</span>
        <UiInput
          v-model="name"
          placeholder="例如：常用工具"
          :maxlength="MAX_NAME"
          @keydown.enter="submit"
        />
      </label>
      <p v-if="error" class="nav-folder-name__error">{{ error }}</p>
    </div>

    <template #actions>
      <UiButton variant="ghost" @click="close">取消</UiButton>
      <UiButton variant="primary" @click="submit">{{ editing ? '保存' : '创建' }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.nav-folder-name {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.nav-folder-name__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.nav-folder-name__label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.nav-folder-name__error {
  color: var(--danger);
  font-size: 12px;
}
</style>
