<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { resolveApiAsset } from '../../api/client'

const props = withDefaults(
  defineProps<{
    src?: string
    name: string
    size?: number
  }>(),
  { src: '', size: 32 },
)

const failed = ref(false)

watch(
  () => props.src,
  () => {
    failed.value = false
  },
)

const url = computed(() => resolveApiAsset((props.src ?? '').trim()))
const initial = computed(() => props.name.trim().slice(0, 1).toUpperCase() || '?')
const style = computed(() => ({
  width: `${props.size}px`,
  height: `${props.size}px`,
  borderRadius: `${Math.max(4, Math.round(props.size / 5))}px`,
  fontSize: `${Math.max(11, Math.round(props.size * 0.42))}px`,
}))
</script>

<template>
  <span class="ui-avatar" :style="style">
    <img v-if="url && !failed" :src="url" alt="" loading="lazy" @error="failed = true" />
    <span v-else class="ui-avatar__initial">{{ initial }}</span>
  </span>
</template>

<style scoped>
.ui-avatar {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-weight: 600;
  line-height: 1;
}

.ui-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ui-avatar__initial {
  user-select: none;
}
</style>
