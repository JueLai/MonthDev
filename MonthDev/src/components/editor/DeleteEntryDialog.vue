<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Trash2 } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import type { DeleteDialogState } from '../../stores/editor'

const props = withDefaults(
  defineProps<{
    target: DeleteDialogState | null
    busy?: boolean
  }>(),
  {
    busy: false,
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'confirm', skipConfirm: boolean): void
}>()

const skipConfirm = ref(false)
const visible = computed(() => Boolean(props.target))
const multiple = computed(() => (props.target?.paths.length ?? 0) > 1)

watch(
  () => props.target,
  (target) => {
    if (target) skipConfirm.value = false
  },
)

function onVisible(value: boolean) {
  if (!value) emit('close')
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="删除"
    :icon="Trash2"
    :width="400"
    :close-on-mask="!busy"
    @update:visible="onVisible"
  >
    <div class="delete-dialog">
      <p class="delete-dialog__text">
        <template v-if="target?.dirty">有未保存的修改，</template>
        <template v-if="multiple">确定删除所选的 {{ target?.paths.length }} 项吗？</template>
        <template v-else>确定删除「{{ target?.name }}」吗？</template>
      </p>
      <p v-if="multiple" class="delete-dialog__list">{{ target?.name }}</p>
      <p class="delete-dialog__hint">删除后不可撤销。</p>
      <label class="delete-dialog__skip">
        <input v-model="skipConfirm" type="checkbox" :disabled="busy" />
        <span>2 小时内不再提示</span>
      </label>
    </div>
    <template #actions>
      <UiButton variant="ghost" :disabled="busy" @click="emit('close')">取消</UiButton>
      <UiButton variant="danger" :loading="busy" @click="emit('confirm', skipConfirm)">
        删除
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.delete-dialog {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.delete-dialog__text {
  margin: 0;
  color: var(--text);
  font-size: 14px;
  line-height: 1.6;
  word-break: break-word;
}

.delete-dialog__list {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
  word-break: break-all;
}

.delete-dialog__hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
}

.delete-dialog__skip {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}

.delete-dialog__skip input {
  width: 13px;
  height: 13px;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
}
</style>
