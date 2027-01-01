<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Cpu, Plus } from 'lucide-vue-next'
import AiModelDialog from '../aichat/AiModelDialog.vue'
import UiButton from '../ui/UiButton.vue'
import { getErrorMessage } from '../../api/client'
import type { AiModelConfig } from '../../api/aiChat'
import {
  clearProjectAgentConfig,
  getProjectAgentConfig,
  saveProjectAgentConfig,
  type ProjectAgentConfig,
  type ProjectConnectionOverride,
} from '../../api/settings'
import { useAiChatStore } from '../../stores/aiChat'
import { useToastStore } from '../../stores/toast'
import SettingsProjectOverrides from './SettingsProjectOverrides.vue'

/**
 * 工作区作用域的「连接与密钥」页：原 SettingsPanels 左侧模型列表（点选即把连接绑定为当前项目的基底连接）
 * + 项目配置概览（覆盖字段 / 清空覆盖）+ 项目级连接字段覆盖。
 *
 * 绑定入口是这次壳改造里唯一不能丢的东西（原来挂在 SettingsPanels 的左侧栏），所以单独抽成一个页面组件，
 * 由 registry 在 project 作用域下渲染。
 */

const props = defineProps<{ projectId: string }>()

const toast = useToastStore()
const aiStore = useAiChatStore()

/** 绑定后自增：重新挂载下方覆盖表单，按新的绑定刷新「当前生效」与继承值 */
const reloadKey = ref(0)
const clearing = ref(false)
/** 左侧模型列表点选后正在保存绑定 */
const binding = ref(false)
const projectConfig = ref<ProjectAgentConfig | null>(null)
/** 「新默认接入」弹框：打开前记下已有连接，关闭后据此找出新建的那一条 */
const connectVisible = ref(false)
const knownIds = ref<Set<string>>(new Set())

const models = computed(() => aiStore.models)
/** 本项目绑定的基底连接；空串表示继承全局默认连接 */
const boundId = computed(() => projectConfig.value?.connection_id ?? '')
/** 「继承全局默认连接」实际会用到的那条连接，用于概览里的说明文字 */
const globalDefault = computed(
  () =>
    models.value.find((item) => item.is_default && item.enabled !== false) ??
    models.value.find((item) => item.enabled !== false) ??
    null,
)
const inheritLabel = computed(() =>
  globalDefault.value ? globalDefault.value.name : '未接入任何连接',
)

/** 覆盖字段名 → 中文名，用于概览里列出本项目覆盖了哪些字段 */
const FIELD_LABELS: Record<string, string> = {
  model: '模型 ID',
  base_url: 'Base URL',
  api_key: 'API Key',
  context_window: '上下文长度',
  compact_ratio: '压缩触发比例',
  compact_tokens: '压缩阈值',
  temperature: '温度',
  top_p: 'top_p',
  max_tokens: '最大输出',
  thinking: '思考模式',
  reasoning_effort: '思考强度',
}

const overrideFields = computed(() =>
  Object.entries(projectConfig.value?.sources ?? {})
    .filter(([, source]) => source === 'project')
    .map(([key]) => FIELD_LABELS[key] ?? key),
)
const projectUpdatedAt = computed(() => {
  const raw = projectConfig.value?.updated_at ?? ''
  if (!raw) return ''
  const time = new Date(raw)
  return Number.isNaN(time.getTime()) ? raw : time.toLocaleString()
})

async function loadProjectConfig() {
  if (!props.projectId) return
  try {
    projectConfig.value = await getProjectAgentConfig(props.projectId)
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

/** 点选模型列表：把该连接设为当前项目的基底连接（只改 connection_id / connection_alias，不碰其它覆盖） */
async function bindConnection(item: AiModelConfig | null) {
  if (binding.value || !props.projectId) return
  const nextId = item?.id ?? ''
  if (nextId === boundId.value) return
  binding.value = true
  try {
    projectConfig.value = await saveProjectAgentConfig(props.projectId, {
      connection_id: nextId,
      connection_alias: item?.name ?? '',
      connection: (projectConfig.value?.overrides.connection ?? {}) as ProjectConnectionOverride,
    })
    reloadKey.value += 1
    toast.success(
      item ? `已把「${item.name}」绑定为当前项目的连接` : '已恢复继承全局默认连接',
    )
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    binding.value = false
  }
}

/** 打开「新默认接入」弹框（复用模型设置表单，新建一条全局连接） */
function openConnectDialog() {
  knownIds.value = new Set(aiStore.models.map((item) => item.id))
  connectVisible.value = true
}

/** 弹框关闭后：新建成功的连接设为全局默认，并绑定为当前项目的连接 */
async function onConnectDialogVisible(value: boolean) {
  connectVisible.value = value
  if (value) return
  try {
    await aiStore.loadModels()
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
  const created = aiStore.models.filter((item) => !knownIds.value.has(item.id))
  if (!created.length) return
  const target = created[created.length - 1]
  try {
    await aiStore.setDefaultModel(target.id)
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
  await bindConnection(target)
  toast.success(`已接入「${target.name}」并设为默认连接`)
}

async function clearOverrides() {
  if (clearing.value || !props.projectId) return
  clearing.value = true
  try {
    projectConfig.value = await clearProjectAgentConfig(props.projectId)
    reloadKey.value += 1
    toast.success('已清空本项目的全部覆盖')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    clearing.value = false
  }
}

async function loadPanel() {
  if (!props.projectId) return
  if (!aiStore.models.length) {
    try {
      await aiStore.loadModels()
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  await loadProjectConfig()
}

watch(() => props.projectId, () => void loadPanel())
onMounted(() => void loadPanel())
</script>

<template>
  <div class="proj-conn">
    <!-- 项目连接绑定：点选即把该连接绑定为当前项目使用的连接 -->
    <section class="proj-conn__block">
      <header class="proj-conn__head">
        <span class="proj-conn__title">
          <Cpu :size="14" />
          项目连接
        </span>
        <span class="proj-conn__count">{{ models.length }}</span>
      </header>
      <p class="proj-conn__hint">
        点选一条连接即把它绑定为当前项目使用的连接；未绑定时继承全局默认连接。
      </p>

      <div class="proj-conn__list">
        <button
          type="button"
          class="proj-conn__item"
          :class="{ 'is-active': !boundId }"
          :disabled="binding"
          @click="bindConnection(null)"
        >
          <span class="proj-conn__name">继承全局默认连接</span>
          <span class="proj-conn__sub">{{ inheritLabel }}</span>
        </button>

        <button
          v-for="item in models"
          :key="item.id"
          type="button"
          class="proj-conn__item"
          :class="{ 'is-active': boundId === item.id, 'is-off': item.enabled === false }"
          :disabled="binding"
          @click="bindConnection(item)"
        >
          <span class="proj-conn__row">
            <span class="proj-conn__name">{{ item.name }}</span>
            <span v-if="item.is_default" class="proj-conn__badge">默认</span>
            <span v-if="item.enabled === false" class="proj-conn__badge is-off">停用</span>
          </span>
          <span class="proj-conn__sub">{{ item.model }}</span>
        </button>

        <button
          type="button"
          class="proj-conn__add"
          :disabled="binding"
          title="接入新连接，并设为全局默认 + 当前项目使用"
          @click="openConnectDialog"
        >
          <Plus :size="13" />
          新默认接入
        </button>
      </div>

      <p v-if="!models.length" class="proj-conn__empty">还没有接入连接</p>
    </section>

    <!-- 项目配置概览：覆盖了哪些字段 + 清空入口 -->
    <section class="projcfg">
      <h3 class="projcfg__title">项目配置</h3>
      <p class="projcfg__hint">
        当前项目对全局默认配置的覆盖保存在 <code>.monthdev/agent.json</code>（可随仓库共享），
        API Key 保存在已 gitignore 的 <code>.monthdev/agent.local.json</code>。
        未覆盖的字段继续跟随全局。
      </p>

      <ul v-if="projectConfig?.warnings?.length" class="projcfg__warnings">
        <li v-for="(warning, index) in projectConfig.warnings" :key="index">
          {{ warning }}
        </li>
      </ul>

      <dl class="projcfg__rows">
        <div class="projcfg__row">
          <dt>当前连接</dt>
          <dd>
            {{
              projectConfig?.connection_id
                ? projectConfig?.connection_name || projectConfig.connection_id
                : `继承全局默认连接（${inheritLabel}）`
            }}
          </dd>
        </div>
        <div class="projcfg__row">
          <dt>配置文件</dt>
          <dd>
            {{ projectConfig?.has_file ? '已创建 .monthdev/agent.json' : '尚未创建（全部继承全局）' }}
          </dd>
        </div>
        <div v-if="projectUpdatedAt" class="projcfg__row">
          <dt>最近更新</dt>
          <dd>{{ projectUpdatedAt }}</dd>
        </div>
        <div class="projcfg__row">
          <dt>覆盖字段</dt>
          <dd>{{ overrideFields.length ? overrideFields.join('、') : '无' }}</dd>
        </div>
      </dl>

      <div class="projcfg__actions">
        <UiButton
          variant="secondary"
          size="sm"
          :loading="clearing"
          :disabled="!projectConfig?.has_file"
          @click="clearOverrides"
        >
          清空本项目全部覆盖
        </UiButton>
        <span class="projcfg__note">清空后所有字段回到继承全局默认，只影响当前项目。</span>
      </div>
    </section>

    <!-- 项目级连接字段覆盖 -->
    <section class="proj-conn__overrides">
      <SettingsProjectOverrides :key="`c-${reloadKey}`" :project-id="projectId" group="connection" />
    </section>

    <AiModelDialog :visible="connectVisible" @update:visible="onConnectDialogVisible" />
  </div>
</template>

<style scoped>
.proj-conn {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.proj-conn__block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.proj-conn__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.proj-conn__title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.proj-conn__count {
  color: var(--text-subtle);
  font-size: 11px;
}

.proj-conn__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.proj-conn__list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.proj-conn__item {
  display: flex;
  flex: 0 1 200px;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.proj-conn__item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.proj-conn__item.is-active {
  border-color: var(--accent-line, var(--border));
  background: var(--accent-soft);
}

.proj-conn__item.is-off {
  opacity: 0.6;
}

.proj-conn__item:disabled {
  cursor: default;
}

.proj-conn__row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.proj-conn__name {
  overflow: hidden;
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.proj-conn__item.is-active .proj-conn__name {
  color: var(--accent-text);
  font-weight: 600;
}

.proj-conn__sub {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.proj-conn__badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-soft, var(--surface-muted));
  color: var(--accent-text);
  font-size: 10px;
  line-height: 1.6;
}

.proj-conn__badge.is-off {
  background: var(--surface-muted);
  color: var(--text-subtle);
}

.proj-conn__add {
  display: inline-flex;
  flex: 0 1 200px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border: 1px dashed var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.proj-conn__add:hover:not(:disabled) {
  border-color: var(--accent-line, var(--accent));
  background: var(--accent-soft);
  color: var(--accent-text);
}

.proj-conn__add:disabled {
  cursor: default;
  opacity: 0.6;
}

.proj-conn__empty {
  margin: 0;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.5;
}

/* ------------------------------------------------------------ 项目配置概览 */

.projcfg {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

.projcfg__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.projcfg__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.7;
}

.projcfg__hint code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-muted);
  font-size: 11px;
}

.projcfg__warnings {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--warning-line, var(--border));
  border-radius: 6px;
  background: var(--warning-soft, var(--surface-muted));
  color: var(--warning, var(--text));
  font-size: 12px;
  list-style: none;
}

.projcfg__rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
}

.projcfg__row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}

.projcfg__row:last-child {
  padding-bottom: 0;
  border-bottom: none;
}

.projcfg__row dt {
  flex: 0 0 84px;
  color: var(--text-muted);
  font-size: 12px;
}

.projcfg__row dd {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  word-break: break-word;
}

.projcfg__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.projcfg__note {
  color: var(--text-subtle);
  font-size: 11px;
}

.proj-conn__overrides {
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

@media (prefers-reduced-motion: reduce) {
  .proj-conn__item,
  .proj-conn__add {
    transition: none;
  }
}
</style>
