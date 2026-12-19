<script setup lang="ts">
import { Box } from 'lucide-vue-next'

defineProps<{
  title: string
}>()
</script>

<template>
  <div class="placeholder">
    <span class="placeholder__icon">
      <Box :size="20" />
    </span>
    <p class="placeholder__title">{{ title }}</p>
    <p class="placeholder__desc">该模块暂未接入内容</p>
  </div>
</template>

<style scoped>
.placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 1040px;
  margin: 0 auto;
  padding: 96px 0;
}

.placeholder__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text-muted);
}

.placeholder__title {
  margin: 8px 0 0;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
}

.placeholder__desc {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.6;
}
</style>
