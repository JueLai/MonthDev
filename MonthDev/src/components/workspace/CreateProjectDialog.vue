<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { CircleAlert, FolderPlus } from 'lucide-vue-next'
import { useWorkspaceStore } from '../../stores/workspace'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'created'): void
}>()

const store = useWorkspaceStore()
const name = ref('')
const nameInput = ref<InstanceType<typeof UiInput> | null>(null)
const busy = computed(() => store.importing)
const errorMessage = computed(() => store.error)

const canSubmit = computed(() => Boolean(name.value.trim()) && !busy.value)

async function submit() {
  if (!canSubmit.value) return

  const project = await store.createProject(name.value.trim())
  if (!project) return

  name.value = ''
  emit('created')
  emit('update:visible', false)
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    store.clearError()
    name.value = ''
    nextTick(() => {
      const element = nameInput.value?.$el as HTMLInputElement | undefined
      element?.focus()
    })
  },
)
</script>

<template>
  <UiDialog
    :visible="visible"
    title="新建项目"
    :icon="FolderPlus"
    :close-on-mask="!busy"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="create-project__field">
      <span class="create-project__label">项目名称</span>
      <UiInput
        ref="nameInput"
        v-model="name"
        placeholder="请输入项目名称"
        :disabled="busy"
        @keydown.enter="submit"
      />
    </div>

    <p v-if="errorMessage" class="create-project__error">
      <CircleAlert :size="13" />
      <span>{{ errorMessage }}</span>
    </p>

    <template #actions>
      <UiButton
        variant="ghost"
        :disabled="busy"
        @click="emit('update:visible', false)"
      >
        取消
      </UiButton>
      <UiButton variant="primary" :loading="busy" :disabled="!canSubmit" @click="submit">
        {{ busy ? '创建中…' : '创建' }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.create-project__field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.create-project__label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.create-project__error {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 12px 0 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.6;
}

.create-project__error svg {
  flex-shrink: 0;
  margin-top: 2px;
}
</style>
