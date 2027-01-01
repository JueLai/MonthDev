<script setup lang="ts">
import SettingsField from './SettingsField.vue'
import SettingsSection from './SettingsSection.vue'
import { findField, type SettingsFieldsSection } from './fields'

/**
 * 把一个设置页面渲染成 demo 那种「分组 + 设置项列表」：
 * 分组来自 fields.ts 的 schema，行由 SettingsField.vue 渲染；
 * 默认插槽放该页的自定义区块（连接列表、同步条…），套同一个 SettingsSection 外壳。
 */

defineProps<{
  sections: SettingsFieldsSection[]
  /** 默认插槽里自定义区块的标题 / 说明（给了就套统一外壳） */
  blockTitle?: string
  blockDesc?: string
}>()
</script>

<template>
  <div class="settings-page">
    <SettingsSection
      v-for="section in sections"
      :key="section.title"
      :title="section.title"
      :desc="section.desc"
    >
      <SettingsField v-for="id in section.fields" :key="id" :field="findField(id)" />
    </SettingsSection>

    <SettingsSection v-if="$slots.default" :title="blockTitle" :desc="blockDesc">
      <slot />
    </SettingsSection>
  </div>
</template>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
}
</style>
