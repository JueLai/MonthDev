<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import UiButton from '../ui/UiButton.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import {
  getFileGuard,
  getProjectFileGuard,
  resetProjectFileGuard,
  saveFileGuard,
  saveProjectFileGuard,
} from '../../api/settings'
import { useToastStore } from '../../stores/toast'

const props = withDefaults(defineProps<{ projectId?: string }>(), { projectId: '' })

/** 有 projectId = 项目作用域：读写 .monthdev/agent.json 的 file_guard 段 */
const isProject = computed(() => Boolean(props.projectId))

const toast = useToastStore()

const denyText = ref('')
const allowText = ref('')
const globalDeny = ref<string[]>([])
const hasOverride = ref(false)
const loading = ref(false)
const saving = ref(false)
const resetting = ref(false)

const PRESETS: Array<{ label: string; patterns: string[] }> = [
  { label: '密钥与证书', patterns: ['.env', '.env.*', '**/*.pem', '**/*.key'] },
  { label: '运行数据与产物', patterns: ['data/**', 'logs/**', 'dist/**', 'node_modules/**'] },
  { label: '数据库文件', patterns: ['**/*.db', '**/*.sqlite', '**/*.sqlite3'] },
]

function toLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function dedupe(lines: string[]): string[] {
  return [...new Set(lines)]
}

function addPreset(patterns: string[]) {
  denyText.value = dedupe([...toLines(denyText.value), ...patterns]).join('\n')
}

function applyResponse(data: {
  deny: string[]
  allow: string[]
  global?: { deny: string[]; allow: string[] }
  project?: { deny: string[]; allow: string[]; is_custom: boolean }
}) {
  // 项目作用域下编辑的是项目自有清单；全局作用域编辑生效值
  denyText.value = (isProject.value ? (data.project?.deny ?? []) : data.deny).join('\n')
  allowText.value = (isProject.value ? (data.project?.allow ?? []) : data.allow).join('\n')
  globalDeny.value = data.global?.deny ?? []
  hasOverride.value = Boolean(data.project?.is_custom)
}

async function load() {
  loading.value = true
  try {
    applyResponse(isProject.value ? await getProjectFileGuard(props.projectId) : await getFileGuard())
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    loading.value = false
  }
}

async function submit() {
  if (saving.value) return
  saving.value = true
  try {
    const payload = {
      deny: toLines(denyText.value),
      allow: toLines(allowText.value),
    }
    const saved = isProject.value
      ? await saveProjectFileGuard(props.projectId, payload)
      : await saveFileGuard(payload)
    applyResponse(saved)
    toast.success(isProject.value ? '项目文件写入保护已保存（仅当前项目生效）' : '文件写入保护已保存')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    saving.value = false
  }
}

/** 清除项目层文件保护，回到继承全局 */
async function resetGuard() {
  if (resetting.value || !isProject.value) return
  resetting.value = true
  try {
    applyResponse(await resetProjectFileGuard(props.projectId))
    toast.success('已恢复为继承全局文件保护')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    resetting.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="guard">
    <div class="guard__intro">
      <h2 class="guard__title">文件写入保护</h2>
      <p class="guard__hint">
        每行一个 glob（<code>*</code> 匹配单段、<code>**</code> 跨目录），命中 <code>deny</code> 的路径会被直接拒绝写入，「例外 allow」只能对 deny 反悔。
        <code>.env</code>、<code>*.pem</code>、<code>.git/**</code> 等内置敏感文件始终受保护，这里只能收紧不能放宽。
      </p>
      <p v-if="isProject" class="guard__hint">
        这里是当前项目的文件保护（写入 <code>.monthdev/agent.json</code>），会与全局默认层取并集。全局已有 deny：
        <code>{{ globalDeny.join('、') || '（空）' }}</code>
      </p>
    </div>

    <div v-if="loading" class="guard__state">加载文件写入保护…</div>
    <template v-else>
      <div class="guard__presets">
        <span class="guard__presets-label">常用模板</span>
        <UiButton
          v-for="preset in PRESETS"
          :key="preset.label"
          variant="secondary"
          size="sm"
          @click="addPreset(preset.patterns)"
        >
          {{ preset.label }}
        </UiButton>
      </div>

      <div class="guard__grid">
        <label class="field">
          <span class="field__label">禁止写入（deny）</span>
          <UiTextarea v-model="denyText" :rows="6" placeholder="每行一个 glob，例如 data/**" />
        </label>
        <label class="field">
          <span class="field__label">例外放行（allow）</span>
          <UiTextarea v-model="allowText" :rows="6" placeholder="每行一个 glob，例如 data/samples/**" />
        </label>
      </div>

      <div class="guard__actions">
        <UiButton
          v-if="isProject && hasOverride"
          variant="secondary"
          size="sm"
          :loading="resetting"
          :disabled="saving"
          @click="resetGuard"
        >
          恢复为继承
        </UiButton>
        <UiButton variant="primary" size="sm" :loading="saving" @click="submit">保存保护规则</UiButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.guard {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.guard__intro {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.guard__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.guard__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.guard__note {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
}

.guard__state {
  padding: 24px 12px;
  border: 1px dashed var(--border);
  border-radius: 6px;
  color: var(--text-subtle);
  font-size: 13px;
  text-align: center;
}

.guard__presets {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.guard__presets-label {
  color: var(--text-muted);
  font-size: 12px;
}

.guard__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 10px;
}

.guard__actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field__label {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
