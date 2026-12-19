<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Library } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'

const props = withDefaults(
  defineProps<{
    visible: boolean
    creating?: boolean
  }>(),
  {
    creating: false,
  },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'submit', name: string): void
}>()

const name = ref('common-docs')
const error = ref('')

const canSubmit = computed(() => Boolean(name.value.trim()) && !props.creating)

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    name.value = 'common-docs'
    error.value = ''
  },
)

function close() {
  if (props.creating) return
  emit('update:visible', false)
}

function submit() {
  const value = name.value.trim()
  if (!value || props.creating) return
  if (/[<>:"\\|?*]/.test(value)) {
    error.value = '名称不能包含 < > : " \\ | ? *'
    return
  }

  error.value = ''
  emit('submit', value)
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="新建项目文档库"
    :icon="Library"
    :width="420"
    :close-on-mask="!creating"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="docs-library">
      <label class="docs-library__field">
        <span>名称</span>
        <UiInput
          v-model="name"
          placeholder="common-docs"
          :disabled="creating"
          @keydown.enter.prevent="submit"
        />
      </label>
      <p v-if="error" class="docs-library__error">{{ error }}</p>
    </div>

    <template #actions>
      <UiButton variant="ghost" :disabled="creating" @click="close">取消</UiButton>
      <UiButton variant="primary" :loading="creating" :disabled="!canSubmit" @click="submit">
        创建
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.docs-library {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.docs-library__field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.docs-library__field > span {
  color: var(--text-muted);
  font-size: 13px;
}

.docs-library__error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}
</style>
