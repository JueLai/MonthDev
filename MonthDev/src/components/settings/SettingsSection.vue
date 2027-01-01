<script setup lang="ts">
/**
 * 设置区块外壳：标题 + 说明 + 分隔线，内容走默认插槽。
 * 字段分组与自定义区块（连接列表、规则编辑器、同步条…）都用它套同一套外观。
 */

defineProps<{
  title?: string
  desc?: string
}>()
</script>

<template>
  <section class="settings-section">
    <header v-if="title || desc" class="settings-section__head">
      <h2 v-if="title" class="settings-section__title">{{ title }}</h2>
      <p v-if="desc" class="settings-section__desc">{{ desc }}</p>
    </header>
    <slot />
  </section>
</template>

<style scoped>
.settings-section + .settings-section {
  margin-top: 28px;
}

.settings-section__head {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}

.settings-section__title {
  margin: 0;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
}

.settings-section__desc {
  margin: 4px 0 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.55;
}
</style>
