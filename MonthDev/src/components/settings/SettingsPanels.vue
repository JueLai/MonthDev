<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  Bot,
  Cpu,
  FileText,
  KeyRound,
  Monitor,
  Plus,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-vue-next'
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
import type { SettingsTab } from '../../stores/ideSettings'
import { useToastStore } from '../../stores/toast'
import SettingsAgentsSection from './SettingsAgentsSection.vue'
import SettingsCommandPolicySection from './SettingsCommandPolicySection.vue'
import SettingsConnectionsSection from './SettingsConnectionsSection.vue'
import SettingsFileGuardSection from './SettingsFileGuardSection.vue'
import SettingsIdeSection from './SettingsIdeSection.vue'
import SettingsModelParamsSection from './SettingsModelParamsSection.vue'
import SettingsProjectOverrides from './SettingsProjectOverrides.vue'
import SettingsRulesSection from './SettingsRulesSection.vue'

type PanelKey = 'connections' | 'model' | 'agents' | 'rules' | 'security' | 'ide'
/** 右侧当前显示的内容：六个配置 tab，或左侧选中的「项目配置」概览 */
type ViewKey = PanelKey | 'project'

/**
 * 治理配置的统一面板：Workspace /settings 页面与 Workbench 的 Agent 设置弹窗共用同一套字段与校验，
 * 作用域由 scope 决定：global 写 SQLite（对所有项目生效），project 写 .monthdev/（仅当前项目生效）。
 */
const props = withDefaults(
  defineProps<{
    /** global = 全局默认（对所有项目生效）；project = 项目覆盖（仅当前项目生效） */
    scope?: 'global' | 'project'
    projectId?: string
    /** 打开时默认选中的 tab：顶栏齿轮与「去设置」链接可直达「界面」 */
    initialTab?: SettingsTab
  }>(),
  { scope: 'global', projectId: '' },
)

const PANELS = [
  { key: 'connections', label: '连接与密钥', icon: KeyRound },
  { key: 'model', label: '模型参数', icon: SlidersHorizontal },
  { key: 'agents', label: 'Agent', icon: Bot },
  { key: 'rules', label: '规则', icon: FileText },
  { key: 'security', label: '安全策略', icon: ShieldAlert },
  { key: 'ide', label: '界面', icon: Monitor },
] as const satisfies ReadonlyArray<{ key: SettingsTab; label: string; icon: unknown }>

const toast = useToastStore()
const aiStore = useAiChatStore()
/** 初始 tab：顶栏齿轮直接给 initialTab='ide' */
const active = ref<ViewKey>(props.initialTab ?? 'connections')
/** 清空覆盖后用它强制重建项目面板，重新拉取配置 */
const reloadKey = ref(0)
const clearing = ref(false)
/** 左侧模型列表点选后正在保存绑定 */
const binding = ref(false)
const projectConfig = ref<ProjectAgentConfig | null>(null)
/** 「新默认接入」弹框：打开前记下已有连接，关闭后据此找出新建的那一条 */
const connectVisible = ref(false)
const knownIds = ref<Set<string>>(new Set())

const projectMode = computed(() => props.scope === 'project')
/** 「界面」在项目作用域也列：它读写的是全局界面偏好，tab 内会注明对全局生效 */
const panels = PANELS

const models = computed(() => aiStore.models)
/** 本项目绑定的基底连接；空串表示继承全局默认连接 */
const boundId = computed(() => projectConfig.value?.connection_id ?? '')
/** 「继承全局默认连接」实际会用到的那条连接，用于列表项下的说明文字 */
const globalDefault = computed(
  () =>
    models.value.find((item) => item.is_default && item.enabled !== false) ??
    models.value.find((item) => item.enabled !== false) ??
    null,
)
const inheritLabel = computed(() =>
  globalDefault.value ? globalDefault.value.name : '未接入任何连接',
)

/** 覆盖字段名 → 中文名，用于「项目配置」面板列出本项目覆盖了哪些字段 */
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

/** 本项目相对全局覆盖了哪些字段 */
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
  if (!projectMode.value || !props.projectId) return
  try {
    projectConfig.value = await getProjectAgentConfig(props.projectId)
  } catch (err) {
    toast.error(getErrorMessage(err))
  }
}

/** 点选左侧模型列表：把该连接设为当前项目的基底连接（只改 connection_id / connection_alias，不碰其它覆盖） */
async function bindConnection(item: AiModelConfig | null, silent = false) {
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
    // 正在看「项目配置」概览时，绑定后回到连接配置页，方便接着调整字段
    if (active.value === 'project') active.value = 'connections'
    // 右侧面板重新挂载，按新的绑定刷新「当前生效」与继承值
    reloadKey.value += 1
    if (!silent) {
      toast.success(
        item ? `已把「${item.name}」绑定为当前项目的连接` : '已恢复继承全局默认连接',
      )
    }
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
  await bindConnection(target, true)
  toast.success(`已接入「${target.name}」并设为默认连接`)
}

async function clearOverrides() {
  if (clearing.value) return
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

async function loadProjectPanel() {
  if (!projectMode.value) return
  if (!aiStore.models.length) {
    try {
      await aiStore.loadModels()
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  await loadProjectConfig()
}

watch(() => props.projectId, () => void loadProjectPanel())
onMounted(() => void loadProjectPanel())
</script>

<template>
  <div class="settings-panels" :class="{ 'is-project': projectMode }">
    <div class="settings-panels__split">
      <!-- 左侧：模型列表（项目作用域显示，点选即绑定为当前项目的基底连接） -->
      <aside v-if="projectMode" class="settings-panels__card settings-panels__card--models">
        <header class="models__head">
          <span class="models__title">
            <Cpu :size="14" />
            模型
          </span>
          <span class="models__count">{{ models.length }}</span>
        </header>

        <div class="models__list">
          <button
            type="button"
            class="models__item models__item--project"
            :class="{ 'is-active': active === 'project' }"
            @click="active = 'project'"
          >
            <span class="models__row">
              <Settings2 :size="12" class="models__item-icon" />
              <span class="models__name">项目配置</span>
            </span>
            <span class="models__sub">
              {{ projectConfig?.has_file ? `${overrideFields.length} 项覆盖` : '全部继承全局' }}
            </span>
          </button>

          <span class="models__divider" aria-hidden="true" />

          <button
            v-for="item in models"
            :key="item.id"
            type="button"
            class="models__item"
            :class="{ 'is-active': boundId === item.id && active !== 'project', 'is-off': item.enabled === false }"
            :disabled="binding"
            @click="bindConnection(item)"
          >
            <span class="models__row">
              <span class="models__name">{{ item.name }}</span>
              <span v-if="item.is_default" class="models__badge">默认</span>
              <span v-if="item.enabled === false" class="models__badge is-off">停用</span>
            </span>
            <span class="models__sub">{{ item.model }}</span>
          </button>

          <p v-if="!models.length" class="models__empty">还没有接入连接</p>
        </div>

        <button
          type="button"
          class="models__add"
          :disabled="binding"
          title="接入新连接，并设为全局默认 + 当前项目使用"
          @click="openConnectDialog"
        >
          <Plus :size="13" />
          新默认接入
        </button>

        <AiModelDialog :visible="connectVisible" @update:visible="onConnectDialogVisible" />
      </aside>

      <!-- 右侧：模型配置面板（配置内容随 tab 切换） -->
      <section class="settings-panels__card settings-panels__card--config">
        <nav class="settings-panels__tabs" role="tablist" aria-label="设置分类">
          <button
            v-for="panel in panels"
            :key="panel.key"
            type="button"
            role="tab"
            class="settings-panels__tab"
            :class="{ 'is-active': active === panel.key }"
            :aria-selected="active === panel.key"
            @click="active = panel.key"
          >
            <component :is="panel.icon" :size="13" />
            {{ panel.label }}
          </button>
        </nav>

        <p v-if="!projectMode" class="settings-panels__scope">
          全局默认：这里的修改会对所有项目生效
        </p>

        <section class="settings-panels__body">
          <template v-if="projectMode">
            <!-- 左侧「项目配置」：项目级覆盖的概览与清空入口 -->
            <div v-if="active === 'project'" class="projcfg">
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
                    {{ projectConfig?.connection_id
                      ? projectConfig?.connection_name || projectConfig.connection_id
                      : `继承全局默认连接（${inheritLabel}）` }}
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
                <span class="projcfg__note">
                  清空后所有字段回到继承全局默认，只影响当前项目。
                </span>
              </div>
            </div>

            <SettingsProjectOverrides
              v-else-if="active === 'connections'"
              :key="`c-${reloadKey}`"
              :project-id="props.projectId"
              group="connection"
            />
            <SettingsProjectOverrides
              v-else-if="active === 'model'"
              :key="`m-${reloadKey}`"
              :project-id="props.projectId"
              group="params"
            />
            <SettingsAgentsSection
              v-else-if="active === 'agents'"
              :key="`p-${reloadKey}`"
              :project-id="props.projectId"
            />
            <SettingsRulesSection
              v-else-if="active === 'rules'"
              :key="`r-${reloadKey}`"
              :project-id="props.projectId"
              :show-project-select="false"
            />
            <SettingsIdeSection v-else-if="active === 'ide'" scope="project" />
            <div v-else :key="`s-${reloadKey}`" class="settings-panels__stack">
              <SettingsCommandPolicySection :project-id="props.projectId" />
              <SettingsFileGuardSection :project-id="props.projectId" />
            </div>
          </template>

          <template v-else>
            <SettingsConnectionsSection v-if="active === 'connections'" />
            <SettingsModelParamsSection v-else-if="active === 'model'" />
            <SettingsAgentsSection v-else-if="active === 'agents'" />
            <SettingsRulesSection v-else-if="active === 'rules'" show-project-select />
            <SettingsIdeSection v-else-if="active === 'ide'" />
            <div v-else class="settings-panels__stack">
              <SettingsCommandPolicySection />
              <SettingsFileGuardSection />
            </div>
          </template>
        </section>
      </section>
    </div>
  </div>
</template>

<style scoped>
.settings-panels {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  color: var(--text);
}

/* 两个独立卡片：中间留 10px 间隔，各自只描边不填色 */
.settings-panels__split {
  display: flex;
  flex: 1;
  gap: 10px;
  min-height: 0;
}

/* 配置面板：无论是全局还是项目作用域，tab / 作用域说明 / 内容都按列排布 */
.settings-panels__card--config {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  min-height: 0;
}

.settings-panels__scope {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
}

.settings-panels__scope code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-muted);
  font-size: 11px;
}

.settings-panels__tabs {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: 4px;
  border-bottom: 1px solid var(--border);
}

.settings-panels__tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: -1px;
  padding: 8px 12px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    color 150ms ease,
    border-color 150ms ease;
}

.settings-panels__tab:hover {
  color: var(--text);
}

.settings-panels__tab.is-active {
  border-bottom-color: var(--accent);
  color: var(--accent-text);
}

.settings-panels__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  box-sizing: border-box;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--settings-panel-bg, var(--surface));
}

.settings-panels__stack {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* ------------------------------------------------------------ 项目作用域 */

.settings-panels.is-project .settings-panels__split {
  align-items: stretch;
}

/* 卡片统一：弹窗容器透明（见 AiChatSettingsDialog 的 plain），卡片自己带底色与阴影，
   于是视觉上是浮在遮罩上的两块独立卡片 */
.is-project .settings-panels__card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
}

.is-project .settings-panels__card--models {
  flex: 0 0 196px;
  gap: 8px;
  padding: 10px;
  overflow: hidden;
}

.is-project .settings-panels__card--config {
  flex: 1;
  gap: 8px;
  padding: 0 12px 12px;
  overflow: hidden;
}
/* 右侧卡片里的内容区不再重复描边与填色 */
.is-project .settings-panels__body {
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
}

.is-project .settings-panels__scope {
  margin-top: -2px;
}

.models__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.models__title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}

.models__count {
  color: var(--text-subtle);
  font-size: 11px;
}

.models__list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.models__item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.models__item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.models__item.is-active {
  border-color: var(--accent-line, var(--border));
  background: var(--accent-soft);
}

.models__item.is-off {
  opacity: 0.6;
}

.models__item:disabled {
  cursor: default;
}

.models__row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.models__name {
  overflow: hidden;
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.models__item.is-active .models__name {
  font-weight: 600;
  color: var(--accent-text);
}

.models__sub {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.models__badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-soft, var(--surface-muted));
  color: var(--accent-text);
  font-size: 10px;
  line-height: 1.6;
}

.models__badge.is-off {
  background: var(--surface-muted);
  color: var(--text-subtle);
}

.models__empty {
  margin: 0;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.5;
}

/* 左侧卡片底部的「新默认接入」：接一条新连接并设为默认 */
.models__add {
  display: inline-flex;
  flex-shrink: 0;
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

.models__add:hover:not(:disabled) {
  border-color: var(--accent-line, var(--accent));
  background: var(--accent-soft);
  color: var(--accent-text);
}

.models__add:disabled {
  cursor: default;
  opacity: 0.6;
}

/* 左侧项目配置项：与下方连接列表用一条细分隔线隔开 */
.models__item--project .models__name {
  font-weight: 600;
}

.models__item-icon {
  flex-shrink: 0;
  color: var(--text-subtle);
}

.models__item--project.is-active .models__item-icon {
  color: var(--accent-text);
}

.models__divider {
  display: block;
  height: 1px;
  margin: 2px 4px;
  background: var(--border);
}

/* ------------------------------------------------------------ 项目配置概览 */

.projcfg {
  display: flex;
  flex-direction: column;
  gap: 12px;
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
  border: 1px solid var(--warning-border, var(--border));
  border-radius: 6px;
  background: var(--warning-bg, var(--surface-muted));
  color: var(--warning-text, var(--text));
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

@media (prefers-reduced-motion: reduce) {
  .models__item,
  .models__add,
  .settings-panels__tab {
    transition: none;
  }
}
</style>
