<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { CircleAlert, CircleCheck, Pencil, PlugZap, Plus, Power, Star } from 'lucide-vue-next'
import AiModelDialog from '../aichat/AiModelDialog.vue'
import UiButton from '../ui/UiButton.vue'
import { getErrorMessage } from '../../api/client'
import { testAiModel, type AiModelConfig } from '../../api/aiChat'
import { useAiChatStore } from '../../stores/aiChat'
import { useToastStore } from '../../stores/toast'

const store = useAiChatStore()
const toast = useToastStore()

const loading = ref(false)
/** 正在执行操作的连接 id，避免同一连接上的按钮被重复点击 */
const busy = ref('')
const dialogVisible = ref(false)
const editingId = ref('')

const models = computed(() => store.models)

function isEnabled(item: AiModelConfig): boolean {
  return item.enabled !== false
}

/** 生效上下文窗口 + 来源说明：显式配置 / 按模型族推断 / 服务端默认 */
function windowLabel(item: AiModelConfig): string {
  const tokens = item.effective_context_window
  if (!tokens) return '按服务端默认'
  const text = `${tokens.toLocaleString()} tokens`
  if (item.context_window_source === 'inferred') {
    return `${text}（按 ${item.context_window_label || '已知模型族'} 推断）`
  }
  if (item.context_window_source === 'default') return `${text}（服务端默认）`
  return text
}

function checkLabel(item: AiModelConfig): string {
  if (!item.last_checked_at) return '尚未测试'
  const time = new Date(item.last_checked_at)
  const text = Number.isNaN(time.getTime()) ? item.last_checked_at : time.toLocaleString()
  return item.last_check_error ? `${text} · 失败` : `${text} · 正常`
}

async function reload() {
  try {
    await store.loadModels()
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

async function testConnection(item: AiModelConfig) {
  if (busy.value) return
  busy.value = item.id
  try {
    const result = await testAiModel({ model_id: item.id })
    await reload()
    toast.success(`连接正常，耗时 ${result.latency_ms} ms`)
  } catch (err) {
    await reload()
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = ''
  }
}

async function makeDefault(item: AiModelConfig) {
  if (busy.value) return
  busy.value = item.id
  try {
    await store.setDefaultModel(item.id)
    toast.success(`已把「${item.name}」设为全局默认连接`)
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = ''
  }
}

async function toggleEnabled(item: AiModelConfig) {
  if (busy.value) return
  const next = !isEnabled(item)
  busy.value = item.id
  try {
    await store.setModelEnabled(item.id, next)
    toast.success(next ? `已启用「${item.name}」` : `已停用「${item.name}」`)
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = ''
  }
}

function openDialog(modelId = '') {
  editingId.value = modelId
  dialogVisible.value = true
}

/** 关闭对话框时刷新列表：连接的新增、编辑与删除都发生在对话框里 */
function onDialogVisible(value: boolean) {
  dialogVisible.value = value
  if (!value) void reload()
}

onMounted(async () => {
  if (store.models.length) return
  loading.value = true
  await reload()
  loading.value = false
})
</script>

<template>
  <div class="connections">
    <div class="connections__head">
      <div class="connections__intro">
        <h2 class="connections__title">连接池</h2>
        <p class="connections__hint">
          这里保存 AI 云服务的连接与密钥，对所有项目生效。停用的连接不会出现在模型选择器中；未指定模型时使用「默认」连接。
        </p>
      </div>
      <UiButton variant="primary" size="sm" @click="openDialog('')">
        <Plus :size="13" />
        接入新连接
      </UiButton>
    </div>

    <div v-if="loading" class="connections__state">加载连接…</div>
    <div v-else-if="!models.length" class="connections__state">
      还没有接入任何连接，点击「接入新连接」填写 Base URL、模型 ID 与 API Key。
    </div>
    <ul v-else class="connections__list">
      <li
        v-for="item in models"
        :key="item.id"
        class="conn"
        :class="{ 'is-disabled': !isEnabled(item) }"
      >
        <div class="conn__main">
          <div class="conn__title">
            <span class="conn__name">{{ item.name }}</span>
            <span v-if="item.is_default" class="conn__badge conn__badge--default">
              <Star :size="11" />
              默认
            </span>
            <span v-if="!isEnabled(item)" class="conn__badge conn__badge--off">已停用</span>
          </div>
          <p class="conn__meta">
            <span class="conn__endpoint">{{ item.base_url || '（使用服务端默认 Base URL）' }}</span>
            <span class="conn__sep">·</span>
            <span>{{ item.model }}</span>
            <span class="conn__sep">·</span>
            <span :class="item.has_api_key ? 'conn__key' : 'conn__key conn__key--empty'">
              {{ item.has_api_key ? 'API Key 已配置' : 'API Key 未配置' }}
            </span>
          </p>
          <p class="conn__sub">
            上下文 {{ windowLabel(item) }}
            <span class="conn__sep">·</span>
            最近测试 {{ checkLabel(item) }}
          </p>
          <p v-if="item.last_check_error" class="conn__error">
            <CircleAlert :size="12" />
            {{ item.last_check_error }}
          </p>
          <p v-else-if="item.last_checked_at" class="conn__ok">
            <CircleCheck :size="12" />
            最近一次连通性测试通过
          </p>
        </div>

        <div class="conn__actions">
          <UiButton
            variant="secondary"
            size="sm"
            :disabled="busy === item.id"
            @click="testConnection(item)"
          >
            <PlugZap :size="13" />
            测试
          </UiButton>
          <UiButton
            v-if="!item.is_default"
            variant="secondary"
            size="sm"
            :disabled="busy === item.id || !isEnabled(item)"
            @click="makeDefault(item)"
          >
            <Star :size="13" />
            设为默认
          </UiButton>
          <UiButton variant="secondary" size="sm" :disabled="busy === item.id" @click="toggleEnabled(item)">
            <Power :size="13" />
            {{ isEnabled(item) ? '停用' : '启用' }}
          </UiButton>
          <UiButton variant="secondary" size="sm" :disabled="busy === item.id" @click="openDialog(item.id)">
            <Pencil :size="13" />
            编辑
          </UiButton>
        </div>
      </li>
    </ul>

    <AiModelDialog :visible="dialogVisible" :model-id="editingId" @update:visible="onDialogVisible" />
  </div>
</template>

<style scoped>
.connections {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.connections__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.connections__intro {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: 560px;
}

.connections__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.connections__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.connections__state {
  padding: 24px 12px;
  border: 1px dashed var(--border);
  border-radius: 6px;
  color: var(--text-subtle);
  font-size: 13px;
  text-align: center;
}

.connections__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.conn {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-muted);
}

.conn.is-disabled {
  opacity: 0.68;
}

.conn__main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1 1 320px;
}

.conn__title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.conn__name {
  font-size: 13px;
  font-weight: 600;
}

.conn__badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.6;
}

.conn__badge--default {
  background: var(--accent-soft, var(--surface));
  color: var(--accent-text);
}

.conn__badge--off {
  background: var(--surface);
  color: var(--text-subtle);
}

.conn__meta,
.conn__sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-all;
}

.conn__sub {
  color: var(--text-subtle);
}

.conn__endpoint {
  font-family: var(--font-mono, inherit);
}

.conn__sep {
  color: var(--border);
}

.conn__key {
  color: var(--text-muted);
}

.conn__key--empty {
  color: var(--warning, var(--text-subtle));
}

.conn__error,
.conn__ok {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
}

.conn__error {
  color: var(--danger, var(--text-muted));
}

.conn__ok {
  color: var(--text-subtle);
}

.conn__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
