<script setup lang="ts">
import type { AiChatBlock as ChatBlock } from '../../stores/aiChat'
import AiChatCompactionBlock from './AiChatCompactionBlock.vue'
import AiChatTextBlock from './AiChatTextBlock.vue'
import AiChatThinkBlock from './AiChatThinkBlock.vue'
import AiChatToolBlock from './AiChatToolBlock.vue'

withDefaults(
  defineProps<{
    block: ChatBlock
    /** 是否为正在流式输出的最后一个块，用于在思考块上显示“思考中…” */
    streaming?: boolean
  }>(),
  { streaming: false },
)

const emit = defineEmits<{
  (e: 'approve', approvalId: string, approved: boolean): void
  (e: 'open-file', path: string): void
  (e: 'open-diff', payload: { path: string; original: string; modified: string }): void
  (e: 'open-terminal', sessionId: string): void
  (e: 'preview-image', src: string): void
}>()
</script>

<template>
  <AiChatTextBlock
    v-if="block.type === 'text'"
    :block="block"
    @open-file="emit('open-file', $event)"
    @preview-image="emit('preview-image', $event)"
  />

  <AiChatThinkBlock
    v-else-if="block.type === 'think'"
    :block="block"
    :streaming="streaming"
  />

  <AiChatCompactionBlock v-else-if="block.type === 'compaction'" :block="block" />

  <AiChatToolBlock
    v-else
    :block="block"
    :streaming="streaming"
    @approve="(approvalId, approved) => emit('approve', approvalId, approved)"
    @open-file="emit('open-file', $event)"
    @open-diff="emit('open-diff', $event)"
    @open-terminal="emit('open-terminal', $event)"
  />
</template>
