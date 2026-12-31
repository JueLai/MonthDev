<script setup lang="ts">
import { computed } from 'vue'
import { MessageSquare, Minus, Monitor, Plus } from 'lucide-vue-next'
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
    <span class="ide-prefs__section-title">
      <Monitor :size="13" />
      界面
    </span>

    <p v-if="props.scope === 'project'" class="ide-prefs__global-note">
      界面偏好是全局习惯，在这里改动对所有项目生效。
    </p>

    <label class="ide-prefs__row">
      <span class="ide-prefs__text">
        <span class="ide-prefs__label">控制台显示 Agent 终端</span>
        <span class="ide-prefs__hint">
          关闭后，控制台的「终端」卡片不再列出 Agent 自动打开的终端；它们仍在终端面板里，
          可正常查看与一键回收。
        </span>
      </span>
      <input
        v-model="showAgentTerminals"
        class="ide-prefs__switch"
        type="checkbox"
        aria-label="控制台显示 Agent 终端"
      />
    </label>

    <span class="ide-prefs__section-title">
      <MessageSquare :size="13" />
      对话
    </span>

    <div class="ide-prefs__row ide-prefs__row--static">
      <span class="ide-prefs__text">
        <span class="ide-prefs__label">对话字号</span>
        <span class="ide-prefs__hint">
          对话面板正文字号（{{ CHAT_FONT_SIZE_MIN }}–{{ CHAT_FONT_SIZE_MAX }}px），代码块与工具块
          一起缩放；在对话面板里也可用 Ctrl + / - / 0 调整。
        </span>
      </span>
      <div class="ide-prefs__stepper">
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
      </div>
    </div>

    <div class="ide-prefs__row ide-prefs__row--static">
      <span class="ide-prefs__text">
        <span class="ide-prefs__label">工具卡片默认展开</span>
        <span class="ide-prefs__hint">
          对话里工具卡片（命令 / 读取 / 写入…）的默认折叠方式：仅写入类指写入、删除类默认展开；
          正在运行的卡片仍会自动展开显示正在执行的命令，结束后回到这里的默认状态。
        </span>
      </span>
      <div class="ide-prefs__segmented" role="group" aria-label="工具卡片默认展开">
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
      </div>
    </div>

    <div class="ide-prefs__bar">
      <span class="ide-prefs__state" :class="{ 'is-pending': ide.pending }">
        {{
          ide.pending
            ? '已保存到本地，尚未同步到服务器'
            : '改动即时生效，并自动同步到服务器（换浏览器登录可恢复）'
        }}
      </span>
      <UiButton
        v-if="ide.pending"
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

.ide-prefs__section-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
}

.ide-prefs__row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ide-prefs__row:hover {
  background: var(--surface-hover);
}

/* 带控件的一行：整行不可点，只有里面的按钮可点 */
.ide-prefs__row--static {
  cursor: default;
}

.ide-prefs__global-note {
  margin: 0;
  padding: 8px 10px;
  border-radius: 5px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.5;
}

.ide-prefs__stepper {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
}

/* 三选一：工具卡片默认展开策略 */
.ide-prefs__segmented {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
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

.ide-prefs__step,
.ide-prefs__value,
.ide-prefs__segment {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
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

.ide-prefs__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.ide-prefs__label {
  font-size: 13px;
  font-weight: 500;
}

.ide-prefs__hint {
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.5;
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
  color: var(--text-subtle);
  font-size: 12px;
}

.ide-prefs__state.is-pending {
  color: var(--warning);
}

@media (prefers-reduced-motion: reduce) {
  .ide-prefs__row,
  .ide-prefs__switch,
  .ide-prefs__switch::after,
  .ide-prefs__step,
  .ide-prefs__value,
  .ide-prefs__segment {
    transition: none;
  }
}
</style>
