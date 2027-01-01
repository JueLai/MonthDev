<script setup lang="ts">
import { computed } from 'vue'
import { MessageSquare, Minus, Monitor, Plus, ShieldCheck } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import type { ToolBlockExpandMode } from '../../api/settings'
import {
  CHAT_FONT_SIZE_DEFAULT,
  CHAT_FONT_SIZE_MAX,
  CHAT_FONT_SIZE_MIN,
  TOOL_BLOCK_EXPAND_OPTIONS,
  clampChatFontSize,
  useIdePrefsStore,
} from '../../stores/idePrefs'
import { useToastStore } from '../../stores/toast'

/**
 * IDE 界面偏好：用户习惯的统一配置处（后续可修改的界面配置都往这里加）。
 * 改动先落 localStorage 立即生效，再防抖同步到后端；这里的「立即同步」用于手动重试。
 *
 * 界面偏好是全局习惯（换项目不变），所以项目作用域的设置弹窗里也能改，只是加一行说明。
 *
 * 排版约定：每行左侧放设置项名称，控件（统一 26px 高）靠右对齐成一条竖线；不再附说明文字，
 * 分组之间只用留白拉开距离，不再描分隔线。
 */

const props = defineProps<{
  /** 在项目作用域下打开时提醒一句：这里的改动对所有项目生效 */
  scope?: 'global' | 'project'
}>()

const ide = useIdePrefsStore()
const toast = useToastStore()

const showAgentTerminals = computed({
  get: () => ide.prefs.showAgentTerminals,
  set: (value: boolean) => ide.setPref('showAgentTerminals', value),
})

const chatFontSize = computed(() => ide.prefs.chatFontSize)

/** 文档助手（四月）是否能读写用户文档库（user-docs/ 前缀） */
const allowDocsAgentUserDocs = computed({
  get: () => ide.prefs.allowDocsAgentUserDocs,
  set: (value: boolean) => ide.setPref('allowDocsAgentUserDocs', value),
})

function stepFontSize(delta: number): void {
  ide.setPref('chatFontSize', clampChatFontSize(chatFontSize.value + delta))
}

function resetFontSize(): void {
  ide.setPref('chatFontSize', CHAT_FONT_SIZE_DEFAULT)
}

const toolBlockExpand = computed(() => ide.prefs.toolBlockExpand)

function setToolBlockExpand(value: ToolBlockExpandMode): void {
  ide.setPref('toolBlockExpand', value)
}

async function syncNow() {
  await ide.flush()
  if (ide.pending) toast.error('已保存到本地，暂未同步到服务器')
  else toast.success('界面配置已同步到服务器')
}
</script>

<template>
  <div class="ide-prefs">
    <p v-if="props.scope === 'project'" class="ide-prefs__note">
      界面偏好是全局习惯，在这里改动对所有项目生效。
    </p>

    <div class="ide-prefs__group">
      <span class="ide-prefs__group-title">
        <Monitor :size="13" />
        界面
      </span>

      <label class="ide-prefs__row ide-prefs__row--clickable">
        <span class="ide-prefs__label">控制台显示 Agent 终端</span>
        <span class="ide-prefs__control">
          <input
            v-model="showAgentTerminals"
            class="ide-prefs__switch"
            type="checkbox"
            aria-label="控制台显示 Agent 终端"
          />
        </span>
      </label>
    </div>

    <div class="ide-prefs__group">
      <span class="ide-prefs__group-title">
        <MessageSquare :size="13" />
        对话
      </span>

      <div class="ide-prefs__row">
        <span class="ide-prefs__label">对话字号</span>
        <span class="ide-prefs__control">
          <button
            type="button"
            class="ide-prefs__step"
            title="缩小（Ctrl -）"
            aria-label="缩小对话字号"
            :disabled="chatFontSize <= CHAT_FONT_SIZE_MIN"
            @click="stepFontSize(-1)"
          >
            <Minus :size="13" />
          </button>
          <button
            type="button"
            class="ide-prefs__value"
            title="恢复默认字号"
            :disabled="chatFontSize === CHAT_FONT_SIZE_DEFAULT"
            @click="resetFontSize"
          >
            {{ chatFontSize }}px
          </button>
          <button
            type="button"
            class="ide-prefs__step"
            title="放大（Ctrl +）"
            aria-label="放大对话字号"
            :disabled="chatFontSize >= CHAT_FONT_SIZE_MAX"
            @click="stepFontSize(1)"
          >
            <Plus :size="13" />
          </button>
        </span>
      </div>

      <div class="ide-prefs__row">
        <span class="ide-prefs__label">工具卡片默认展开</span>
        <span class="ide-prefs__control" role="group" aria-label="工具卡片默认展开">
          <button
            v-for="option in TOOL_BLOCK_EXPAND_OPTIONS"
            :key="option.value"
            type="button"
            class="ide-prefs__segment"
            :class="{ 'is-active': toolBlockExpand === option.value }"
            :aria-pressed="toolBlockExpand === option.value"
            @click="setToolBlockExpand(option.value)"
          >
            {{ option.label }}
          </button>
        </span>
      </div>
    </div>

    <div class="ide-prefs__group">
      <span class="ide-prefs__group-title">
        <ShieldCheck :size="13" />
        安全与规则
      </span>

      <label class="ide-prefs__row ide-prefs__row--clickable">
        <span class="ide-prefs__label">允许四月访问用户文档</span>
        <span class="ide-prefs__control">
          <input
            v-model="allowDocsAgentUserDocs"
            class="ide-prefs__switch"
            type="checkbox"
            aria-label="允许四月访问用户文档"
          />
        </span>
      </label>
    </div>

    <div v-if="ide.pending" class="ide-prefs__bar">
      <span class="ide-prefs__state is-pending">已保存到本地，尚未同步到服务器</span>
      <UiButton
        variant="secondary"
        size="sm"
        :loading="ide.syncing"
        @click="syncNow"
      >
        立即同步
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.ide-prefs {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ide-prefs__note {
  margin: 0;
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.5;
}

.ide-prefs__group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ide-prefs__group-title {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  margin-bottom: 2px;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
}

/* 两列栅格：左列名称自适应，右列控件靠右对齐 —— 控件共用一条右基线 */
.ide-prefs__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding: 4px 0;
}

.ide-prefs__row--clickable {
  cursor: pointer;
}

.ide-prefs__row--clickable:hover .ide-prefs__label {
  color: var(--accent);
}

.ide-prefs__label {
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  transition: color 150ms ease;
}

/* 控件统一 26px 高、靠右对齐，行的内容再变也不会串位 */
.ide-prefs__control {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  height: 26px;
  min-width: 0;
}

.ide-prefs__step,
.ide-prefs__value,
.ide-prefs__segment {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease;
}

.ide-prefs__step {
  width: 26px;
  padding: 0;
}

.ide-prefs__value {
  min-width: 46px;
  padding: 0 6px;
  font-variant-numeric: tabular-nums;
}

.ide-prefs__segment {
  padding: 0 8px;
  white-space: nowrap;
}

.ide-prefs__segment.is-active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  cursor: default;
}

.ide-prefs__step:hover:not(:disabled),
.ide-prefs__value:hover:not(:disabled),
.ide-prefs__segment:hover:not(.is-active) {
  background: var(--surface-hover);
  border-color: var(--border-strong);
  color: var(--text);
}

.ide-prefs__step:disabled,
.ide-prefs__value:disabled {
  opacity: 0.45;
  cursor: default;
}

.ide-prefs__step:focus-visible,
.ide-prefs__value:focus-visible,
.ide-prefs__segment:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.ide-prefs__switch {
  position: relative;
  flex-shrink: 0;
  width: 34px;
  height: 18px;
  margin: 0;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  background: var(--surface);
  cursor: pointer;
  appearance: none;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.ide-prefs__switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--text-subtle);
  transition:
    transform 150ms ease,
    background-color 150ms ease;
}

.ide-prefs__switch:checked {
  border-color: var(--accent);
  background: var(--accent);
}

.ide-prefs__switch:checked::after {
  background: #fff;
  transform: translateX(16px);
}

.ide-prefs__switch:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}

.ide-prefs__bar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ide-prefs__state {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--warning);
}

@media (prefers-reduced-motion: reduce) {
  .ide-prefs__label,
  .ide-prefs__switch,
  .ide-prefs__switch::after,
  .ide-prefs__step,
  .ide-prefs__value,
  .ide-prefs__segment {
    transition: none;
  }
}
</style>
