<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleAlert, Settings } from 'lucide-vue-next'
import type { Project } from '../../api/types'
import { useWorkspaceStore } from '../../stores/workspace'
import UiAvatar from '../ui/UiAvatar.vue'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiFile from '../ui/UiFile.vue'
import UiInput from '../ui/UiInput.vue'
import UiTextarea from '../ui/UiTextarea.vue'

const props = defineProps<{
  visible: boolean
  project: Project | null
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'updated', project: Project): void
}>()

const store = useWorkspaceStore()
const picked = ref<File[]>([])
const nameValue = ref('')
const descriptionValue = ref('')
const busy = computed(() => store.savingLogo || store.savingProject)
const errorMessage = computed(() => store.error)

const dirty = computed(() => {
  const project = props.project
  if (!project) return false
  return (
    nameValue.value.trim() !== project.name ||
    descriptionValue.value.trim() !== project.description ||
    picked.value.length > 0
  )
})

const canSubmit = computed(() => Boolean(nameValue.value.trim()) && dirty.value && !busy.value)

function close() {
  if (busy.value) return
  emit('update:visible', false)
}

function reset() {
  nameValue.value = props.project?.name ?? ''
  descriptionValue.value = props.project?.description ?? ''
  picked.value = []
}

async function submit() {
  const project = props.project
  if (!project || !canSubmit.value) return

  const name = nameValue.value.trim()
  const description = descriptionValue.value.trim()

  let current = project
  const patch: { name?: string; description?: string } = {}
  if (name !== project.name) patch.name = name
  if (description !== project.description) patch.description = description

  if (Object.keys(patch).length) {
    const updated = await store.updateProject(project.id, patch)
    if (!updated) return
    current = updated
  }

  const file = picked.value[0]
  if (file) {
    const updated = await store.uploadLogo(current.id, file)
    if (!updated) return
    current = updated
  }

  picked.value = []
  emit('updated', current)
  emit('update:visible', false)
}

async function remove() {
  const project = props.project
  if (!project) return

  const updated = await store.removeLogo(project.id)
  if (!updated) return

  emit('updated', updated)
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    store.clearError()
    reset()
  },
)
</script>

<template>
  <UiDialog
    :visible="visible"
    title="项目设置"
    :icon="Settings"
    :close-on-mask="!busy"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="project-settings">
      <div class="project-settings__field">
        <span class="project-settings__label">项目名称</span>
        <UiInput
          v-model="nameValue"
          placeholder="请输入项目名称"
          :disabled="busy || project?.source.type === 'self'"
        />
        <span v-if="project?.source.type === 'self'" class="project-settings__hint">
          内置自身项目名称固定，可修改描述与 Logo
        </span>
      </div>

      <div class="project-settings__logo">
        <UiAvatar :src="project?.logo_url" :name="nameValue || (project?.name ?? '')" :size="56" />

        <div class="project-settings__field">
          <span class="project-settings__label">项目 Logo</span>
          <UiFile
            v-model="picked"
            accept="image/png,image/jpeg,image/gif,image/webp"
            :disabled="busy"
          />
          <UiButton
            v-if="project?.logo_url && (project.source.type !== 'self' || project.logo_url.startsWith('/api/'))"
            variant="ghost"
            size="sm"
            :disabled="busy"
            @click="remove"
          >
            移除当前 Logo
          </UiButton>
        </div>
      </div>

      <div class="project-settings__field">
        <span class="project-settings__label">项目描述</span>
        <UiTextarea v-model="descriptionValue" :rows="3" placeholder="请输入项目描述" :disabled="busy" />
      </div>
    </div>

    <p v-if="errorMessage" class="project-settings__error">
      <CircleAlert :size="13" />
      <span>{{ errorMessage }}</span>
    </p>

    <template #actions>
      <UiButton variant="ghost" :disabled="busy" @click="close">取消</UiButton>
      <UiButton variant="primary" :loading="busy" :disabled="!canSubmit" @click="submit">
        {{ busy ? '保存中…' : '保存' }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.project-settings {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.project-settings__logo {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}

.project-settings__field {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}

.project-settings__label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.project-settings__hint {
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.5;
}

.project-settings__error {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 12px 0 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.6;
}

.project-settings__error svg {
  flex-shrink: 0;
  margin-top: 2px;
}
</style>
