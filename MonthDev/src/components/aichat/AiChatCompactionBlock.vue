<script setup lang="ts">
import { Scissors } from 'lucide-vue-next'
import type { AiChatBlock as ChatBlock } from '../../stores/aiChat'

type CompactionBlock = Extract<ChatBlock, { type: 'compaction' }>

defineProps<{
  block: CompactionBlock
}>()

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`
  return String(value)
}
</script>

<template>
  <div class="ai-chat__compaction">
    <Scissors :size="11" class="ai-chat__compaction-icon" />
    <span class="ai-chat__compaction-text">
      已压缩上下文<span v-if="block.compacted_messages > 0"
        >：{{ block.compacted_messages }} 条消息</span
      >
    </span>
    <span class="ai-chat__compaction-tokens">
      {{ formatTokens(block.tokens_before) }} → {{ formatTokens(block.tokens_after) }} tokens
    </span>
  </div>
</template>

<style scoped>
.ai-chat__compaction {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 5px;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.5;
}

.ai-chat__compaction-icon {
  flex-shrink: 0;
}

.ai-chat__compaction-text {
  white-space: nowrap;
}

.ai-chat__compaction-tokens {
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 10.5px;
  opacity: 0.8;
}
</style>
