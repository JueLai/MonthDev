<script setup lang="ts">
import UiButton from './UiButton.vue'
import UiDialog from './UiDialog.vue'

withDefaults(
  defineProps<{
    visible: boolean
    title: string
    confirmText?: string
    cancelText?: string
    danger?: boolean
    loading?: boolean
    width?: number
  }>(),
  {
    confirmText: '确定',
    cancelText: '取消',
    danger: false,
    loading: false,
    width: 400,
  },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'confirm'): void
}>()
</script>

<template>
  <UiDialog
    :visible="visible"
    :title="title"
    :width="width"
    @update:visible="emit('update:visible', $event)"
  >
    <p class="ui-confirm__message"><slot /></p>
    <template #actions>
      <UiButton variant="secondary" @click="emit('update:visible', false)">
        {{ cancelText }}
      </UiButton>
      <UiButton
        :variant="danger ? 'danger' : 'primary'"
        :loading="loading"
        @click="emit('confirm')"
      >
        {{ confirmText }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.ui-confirm__message {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
</style>
