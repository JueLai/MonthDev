<script setup lang="ts">
import { ref } from 'vue'
import { Cpu, Trash2 } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import { getErrorMessage } from '../../api/client'
import { useAiChatStore } from '../../stores/aiChat'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ (e: 'update:visible', value: boolean): void }>()

const store = useAiChatStore()
const toast = useToastStore()

const name = ref('')
const baseUrl = ref('')
const model = ref('')
const apiKey = ref('')
const saving = ref(false)
const removing = ref('')

async function submit() {
  if (saving.value) return
  if (!name.value.trim()) {
    toast.error('请填写模型名称')
    return
  }
  if (!model.value.trim()) {
    toast.error('请填写模型 ID')
    return
  }
  saving.value = true
  try {
    await store.addModel({
      name: name.value.trim(),
      base_url: baseUrl.value.trim(),
      model: model.value.trim(),
      api_key: apiKey.value.trim(),
    })
    toast.success('模型已接入')
    name.value = ''
    baseUrl.value = ''
    model.value = ''
    apiKey.value = ''
    emit('update:visible', false)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    saving.value = false
  }
}

async function remove(id: string) {
  if (removing.value) return
  removing.value = id
  try {
    await store.removeModel(id)
    toast.success('模型已移除')
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    removing.value = ''
  }
}
</script>

<template>
  <UiDialog
    :visible="props.visible"
    title="接入模型"
    :icon="Cpu"
    :width="540"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="ai-model">
      <section v-if="store.models.length" class="ai-model__list">
        <h3 class="ai-model__label">已接入的模型</h3>
        <div v-for="item in store.models" :key="item.id" class="ai-model__item">
          <div class="ai-model__meta">
            <span class="ai-model__name">{{ item.name }}</span>
            <span class="ai-model__sub">{{ item.model }} · {{ item.base_url || '默认地址' }}</span>
          </div>
          <button
            type="button"
            class="ai-model__remove"
            title="移除该模型"
            :disabled="removing === item.id"
            @click="remove(item.id)"
          >
            <Trash2 :size="13" />
          </button>
        </div>
      </section>

      <section class="ai-model__form">
        <h3 class="ai-model__label">新增模型</h3>
        <label class="ai-model__field">
          <span class="ai-model__field-name">名称</span>
          <UiInput v-model="name" placeholder="例如 DeepSeek" />
        </label>
        <label class="ai-model__field">
          <span class="ai-model__field-name">Base URL</span>
          <UiInput v-model="baseUrl" placeholder="https://api.deepseek.com/v1" />
        </label>
        <label class="ai-model__field">
          <span class="ai-model__field-name">模型 ID</span>
          <UiInput v-model="model" placeholder="deepseek-chat" />
        </label>
        <label class="ai-model__field">
          <span class="ai-model__field-name">API Key</span>
          <UiInput v-model="apiKey" type="password" placeholder="sk-..." />
        </label>
        <p class="ai-model__hint">兼容 OpenAI Chat Completions 协议的接口均可接入。</p>
      </section>
    </div>

    <template #actions>
      <UiButton variant="secondary" size="sm" @click="emit('update:visible', false)">
        取消
      </UiButton>
      <UiButton variant="primary" size="sm" :loading="saving" @click="submit">
        接入
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.ai-model {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.ai-model__label {
  margin: 0 0 8px;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.ai-model__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 180px;
  overflow-y: auto;
}

.ai-model__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.ai-model__meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ai-model__name {
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

.ai-model__sub {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-model__remove {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-model__remove:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.ai-model__remove:disabled {
  opacity: 0.4;
  cursor: default;
}

.ai-model__form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ai-model__field {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ai-model__field-name {
  flex-shrink: 0;
  width: 72px;
  color: var(--text-muted);
  font-size: 13px;
}

.ai-model__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.6;
}
</style>
