<script setup lang="ts">
import { ref, watch } from 'vue'
import { Brain, ChevronDown } from 'lucide-vue-next'
import type { AiChatBlock as ChatBlock } from '../../stores/aiChat'
import { collapseHeight } from '../../utils/collapse'
import { vStickBottom } from '../../utils/stickBottom'

type ThinkBlock = Extract<ChatBlock, { type: 'think' }>

const props = withDefaults(
  defineProps<{
    block: ThinkBlock
    /** 是否为正在流式输出的最后一个块，用于显示“思考中…” */
    streaming?: boolean
  }>(),
  { streaming: false },
)

/** 块内折叠状态默认收起，点击 header 展开/收起 */
const expanded = ref(false)

/** 正在思考时自动展开，思考结束后自动收起 */
watch(
  () => props.streaming,
  (active, wasActive) => {
    if (active) expanded.value = true
    else if (wasActive) expanded.value = false
  },
  { immediate: true },
)
</script>

<template>
  <div class="ai-chat__think">
    <button
      type="button"
      class="ai-chat__think-head"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <Brain :size="12" class="ai-chat__think-icon" />
      <span class="ai-chat__think-title">思考过程</span>
      <span v-if="streaming" class="ai-chat__think-hint">思考中…</span>
      <ChevronDown
        :size="12"
        class="ai-chat__tool-chevron"
        :class="{ 'is-collapsed': !expanded }"
      />
    </button>
    <Transition v-bind="collapseHeight">
      <div v-if="expanded" v-stick-bottom class="ai-chat__think-body">{{ block.text }}</div>
    </Transition>
  </div>
</template>

<style scoped>
.ai-chat__think {
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.ai-chat__think-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.ai-chat__think-head:hover {
  background: var(--surface-hover);
}

.ai-chat__think-head:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.ai-chat__think-icon {
  flex-shrink: 0;
}

.ai-chat__think-title {
  flex: 1;
  min-width: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.ai-chat__think-hint {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
}

.ai-chat__think-body {
  max-height: 260px;
  padding: 7px 9px;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--code-bg);
  color: var(--text-muted);
  font-size: 11.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.ai-chat__tool-chevron {
  flex-shrink: 0;
  color: var(--text-subtle);
  transition: transform 150ms ease;
}

.ai-chat__tool-chevron.is-collapsed {
  transform: rotate(-90deg);
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__tool-chevron {
    transition: none;
  }

  .ai-chat__think-head {
    transition: none;
  }
}
</style>
