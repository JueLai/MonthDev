<script setup lang="ts">
import { computed } from 'vue'

/**
 * 搜索命中高亮：把文本按查询词切开，命中的片段包成 <mark>。
 * 大小写不敏感，查询为空时原样输出。
 */

const props = defineProps<{ text: string; query: string }>()

interface Part {
  text: string
  hit: boolean
}

const parts = computed<Part[]>(() => {
  const source = props.text ?? ''
  const q = props.query.trim()
  if (!q) return [{ text: source, hit: false }]

  const lower = source.toLowerCase()
  const needle = q.toLowerCase()
  const out: Part[] = []
  let from = 0
  let at = lower.indexOf(needle, from)
  while (at !== -1) {
    if (at > from) out.push({ text: source.slice(from, at), hit: false })
    out.push({ text: source.slice(at, at + needle.length), hit: true })
    from = at + needle.length
    at = lower.indexOf(needle, from)
  }
  if (from < source.length) out.push({ text: source.slice(from), hit: false })
  return out
})
</script>

<template>
  <template v-for="(part, index) in parts" :key="index">
    <mark v-if="part.hit" class="hl">{{ part.text }}</mark>
    <template v-else>{{ part.text }}</template>
  </template>
</template>

<style scoped>
.hl {
  padding: 0 1px;
  border-radius: 2px;
  background: var(--mark-bg);
  color: inherit;
}
</style>
