<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { FileCog, Gauge, RefreshCw } from 'lucide-vue-next'
import ControlCard from './ControlCard.vue'
import UiButton from '../ui/UiButton.vue'
import { getErrorMessage } from '../../api/client'
import {
  createStatsConfig,
  fetchProjectStats,
  type ProjectStats,
} from '../../api/projectPanel'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  projectId: string
}>()

const toast = useToastStore()
const stats = ref<ProjectStats | null>(null)
const loading = ref(false)
const creatingConfig = ref(false)

const topLanguages = computed(() => (stats.value?.languages ?? []).slice(0, 6))
const maxLines = computed(() => Math.max(1, ...topLanguages.value.map((item) => item.lines)))

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value >= 100 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}

function formatNumber(value: number): string {
  return value.toLocaleString('zh-CN')
}

async function load(force = false) {
  if (!props.projectId) return
  loading.value = true
  try {
    stats.value = await fetchProjectStats(props.projectId, force)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    loading.value = false
  }
}

async function generateConfig() {
  creatingConfig.value = true
  try {
    const result = await createStatsConfig(props.projectId)
    toast.success(result.created ? '已生成排除配置' : '配置文件已存在')
    await load(true)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    creatingConfig.value = false
  }
}

onMounted(() => void load())
watch(
  () => props.projectId,
  () => void load(true),
)
</script>

<template>
  <ControlCard title="项目规模" :icon="Gauge" body-height="240px">
    <template #actions>
      <UiButton
        v-if="stats && !stats.config_exists"
        variant="ghost"
        size="sm"
        :loading="creatingConfig"
        @click="generateConfig"
      >
        <FileCog :size="13" />
        生成配置
      </UiButton>
      <UiButton variant="ghost" size="sm" :loading="loading" @click="load(true)">
        <RefreshCw v-if="!loading" :size="13" />
      </UiButton>
    </template>

    <div v-if="loading && !stats" class="size__state">扫描中…</div>
    <div v-else-if="!stats" class="size__state">暂无数据</div>
    <div v-else class="size">
      <div class="size__summary">
        <div class="size__metric">
          <span class="size__value">{{ formatBytes(stats.total_bytes) }}</span>
          <span class="size__label">总大小</span>
        </div>
        <div class="size__metric">
          <span class="size__value">{{ formatNumber(stats.total_files) }}</span>
          <span class="size__label">文件</span>
        </div>
        <div class="size__metric">
          <span class="size__value">{{ formatNumber(stats.code_lines) }}</span>
          <span class="size__label">代码行</span>
        </div>
      </div>

      <div class="size__languages">
        <div v-for="item in topLanguages" :key="item.language" class="size__language">
          <span class="size__language-name">{{ item.language }}</span>
          <span class="size__bar" aria-hidden="true">
            <span :style="{ width: `${Math.max(4, (item.lines / maxLines) * 100)}%` }" />
          </span>
          <span class="size__language-lines">{{ formatNumber(item.lines) }}</span>
        </div>
      </div>

      <div class="size__footer">
        <span>{{ stats.config_file }}</span>
        <span>
          已排除 {{ stats.excluded.length }} 类目录
          <template v-if="stats.truncated"> · 扫描已截断</template>
        </span>
      </div>
    </div>
  </ControlCard>
</template>

<style scoped>
.size {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
}

.size__summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.size__metric {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px;
  border-radius: 4px;
  background: var(--surface-muted);
}

.size__value {
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.size__label {
  color: var(--text-subtle);
  font-size: 10px;
}

.size__languages {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.size__language {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
}

.size__language-name {
  flex-shrink: 0;
  width: 72px;
  overflow: hidden;
  color: var(--text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.size__bar {
  flex: 1;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--surface-muted);
}

.size__bar span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--accent);
}

.size__language-lines {
  flex-shrink: 0;
  width: 52px;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  text-align: right;
}

.size__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
  color: var(--text-subtle);
  font-size: 10px;
}

.size__footer span:first-child {
  overflow: hidden;
  font-family: var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.size__state {
  padding: 20px 12px;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}
</style>
