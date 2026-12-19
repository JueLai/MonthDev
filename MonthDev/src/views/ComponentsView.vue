<script setup lang="ts">
import { ref } from 'vue'
import UiButton from '../components/ui/UiButton.vue'
import UiInput from '../components/ui/UiInput.vue'
import UiNumberInput from '../components/ui/UiNumberInput.vue'
import UiTextarea from '../components/ui/UiTextarea.vue'
import UiSelect from '../components/ui/UiSelect.vue'
import UiRadioGroup from '../components/ui/UiRadioGroup.vue'
import UiCheckboxGroup from '../components/ui/UiCheckboxGroup.vue'
import UiPagination from '../components/ui/UiPagination.vue'
import UiSearch from '../components/ui/UiSearch.vue'
import UiPassword from '../components/ui/UiPassword.vue'
import UiFile from '../components/ui/UiFile.vue'

const name = ref('')
const count = ref(3)
const remark = ref('')
const framework = ref('vue')
const plan = ref('pro')
const features = ref<string[]>(['tabs'])
const page = ref(3)
const keyword = ref('')
const password = ref('')
const files = ref<File[]>([])

const frameworkOptions = [
  { label: 'Vue', value: 'vue' },
  { label: 'React', value: 'react' },
  { label: 'Svelte', value: 'svelte' },
]

const planOptions = [
  { label: '免费版', value: 'free' },
  { label: '专业版', value: 'pro' },
  { label: '团队版', value: 'team' },
]

const featureOptions = [
  { label: '文件树', value: 'tree' },
  { label: '多标签', value: 'tabs' },
  { label: '差异对比', value: 'diff' },
]
</script>

<template>
  <div class="components">
    <section class="demo-section">
      <h2 class="demo-section__title">按钮</h2>
      <div class="demo-row">
        <UiButton variant="primary">主要按钮</UiButton>
        <UiButton variant="secondary">次要按钮</UiButton>
        <UiButton variant="ghost">幽灵按钮</UiButton>
        <UiButton variant="danger">删除</UiButton>
        <UiButton variant="primary" disabled>禁用</UiButton>
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">输入框</h2>
      <div class="demo-row">
        <UiInput v-model="name" placeholder="请输入名称" class="demo-field" />
        <UiInput model-value="只读内容" disabled class="demo-field" />
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">数字输入框</h2>
      <div class="demo-row">
        <UiNumberInput v-model="count" :min="0" :max="99" />
        <UiNumberInput :model-value="5" disabled />
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">文本域</h2>
      <div class="demo-row">
        <UiTextarea v-model="remark" placeholder="请输入描述" class="demo-textarea" />
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">下拉框</h2>
      <div class="demo-row">
        <UiSelect v-model="framework" :options="frameworkOptions" />
        <UiSelect :options="frameworkOptions" placeholder="禁用状态" disabled />
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">单选</h2>
      <div class="demo-row">
        <UiRadioGroup v-model="plan" :options="planOptions" />
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">多选</h2>
      <div class="demo-row">
        <UiCheckboxGroup v-model="features" :options="featureOptions" />
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">分页</h2>
      <div class="demo-row">
        <UiPagination v-model="page" :total="12" />
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">搜索框</h2>
      <div class="demo-row">
        <UiSearch v-model="keyword" placeholder="搜索项目" />
        <UiSearch :model-value="''" placeholder="禁用状态" disabled />
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">密码框</h2>
      <div class="demo-row">
        <UiPassword v-model="password" />
      </div>
    </section>

    <section class="demo-section">
      <h2 class="demo-section__title">文件</h2>
      <div class="demo-row">
        <UiFile v-model="files" multiple />
      </div>
    </section>
  </div>
</template>

<style scoped>
.components {
  max-width: 1040px;
  margin: 0 auto;
}

.demo-section {
  padding: 20px 0;
  border-bottom: 1px solid var(--border);
}

.demo-section:first-child {
  padding-top: 0;
}

.demo-section:last-child {
  border-bottom: none;
}

.demo-section__title {
  margin: 0 0 12px;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}

.demo-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.demo-field {
  width: 220px;
}

.demo-textarea {
  max-width: 520px;
}
</style>
