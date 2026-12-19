<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CloudUpload } from 'lucide-vue-next'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiButton from '../ui/UiButton.vue'
import UiSelect from '../ui/UiSelect.vue'
import type { GiteaInstance } from '../../api/gitea'

const props = withDefaults(
  defineProps<{
    visible: boolean
    instances: GiteaInstance[]
    defaultName?: string
    remotes?: string[]
    saving?: boolean
    error?: string
  }>(),
  {
    defaultName: '',
    remotes: () => [],
    saving: false,
    error: '',
  },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (
    e: 'submit',
    input: { instance: string; name: string; description: string; private: boolean; remote: string },
  ): void
}>()

const instance = ref('')
const name = ref('')
const description = ref('')
const isPrivate = ref(true)
const remote = ref('')

const instanceOptions = computed(() =>
  props.instances.map((item) => ({ label: item.name, value: item.id })),
)

const canSubmit = computed(() => Boolean(instance.value && name.value.trim() && remote.value.trim()))

/** 远程名称尽量沿用 origin，已存在时顺延，避免直接冲突。 */
function freeRemoteName(): string {
  const used = new Set(props.remotes)
  if (!used.has('origin')) return 'origin'
  let index = 2
  while (used.has(`gitea-${index}`)) index += 1
  return `gitea-${index}`
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    instance.value = props.instances[0]?.id ?? ''
    name.value = props.defaultName
    description.value = ''
    isPrivate.value = true
    remote.value = freeRemoteName()
  },
  { immediate: true },
)

function close() {
  emit('update:visible', false)
}

function submit() {
  if (!canSubmit.value || props.saving) return
  emit('submit', {
    instance: instance.value,
    name: name.value.trim(),
    description: description.value.trim(),
    private: isPrivate.value,
    remote: remote.value.trim(),
  })
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="在 Gitea 创建仓库并推送"
    :icon="CloudUpload"
    :width="460"
    :close-on-mask="!saving"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="form">
      <label class="field">
        <span>Gitea 实例</span>
        <UiSelect v-model="instance" :options="instanceOptions" :disabled="saving" />
      </label>
      <label class="field">
        <span>仓库名称</span>
        <UiInput v-model="name" placeholder="my-project" :disabled="saving" />
      </label>
      <label class="field">
        <span>仓库描述</span>
        <UiInput v-model="description" placeholder="可选" :disabled="saving" />
      </label>
      <label class="field">
        <span>远程名称</span>
        <UiInput v-model="remote" placeholder="origin" :disabled="saving" />
      </label>

      <label class="check">
        <input v-model="isPrivate" type="checkbox" :disabled="saving" />
        <span>私有仓库</span>
      </label>

      <p v-if="error" class="form__error">{{ error }}</p>
    </div>

    <template #actions>
      <UiButton variant="ghost" :disabled="saving" @click="close">取消</UiButton>
      <UiButton variant="primary" :loading="saving" :disabled="!canSubmit" @click="submit">
        创建并推送
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.field > span {
  color: var(--text-muted);
  font-size: 13px;
}

.field :deep(.ui-select) {
  width: 100%;
}

.check {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--text);
  font-size: 13px;
  cursor: pointer;
}

.check input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--text);
}

.form__error {
  margin: 0;
  color: var(--danger);
  font-size: 13px;
  line-height: 1.5;
}
</style>
