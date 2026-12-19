<script setup lang="ts">
import { ref, watch } from 'vue'
import { GitCommitHorizontal } from 'lucide-vue-next'
import PatchView from '../versions/PatchView.vue'
import UiDialog from '../ui/UiDialog.vue'
import { getErrorMessage } from '../../api/client'
import { fetchGiteaCommit, type GiteaCommitDetail } from '../../api/gitea'
import { formatRelativeTime } from '../../utils/time'

const props = defineProps<{
  visible: boolean
  instance: string
  owner: string
  repo: string
  sha: string
}>()

const emit = defineEmits<{
  (event: 'update:visible', value: boolean): void
  (event: 'select-file', path: string): void
}>()

const detail = ref<GiteaCommitDetail | null>(null)
const loading = ref(false)
const error = ref('')

watch(
  () => [props.visible, props.sha] as const,
  async ([visible, sha]) => {
    if (!visible || !sha) return
    loading.value = true
    error.value = ''
    try {
      detail.value = await fetchGiteaCommit(props.instance, props.owner, props.repo, sha)
    } catch (err) {
      detail.value = null
      error.value = getErrorMessage(err)
    } finally {
      loading.value = false
    }
  },
  { immediate: true },
)
</script>

<template>
  <UiDialog
    :visible="visible"
    :title="detail?.title || '提交详情'"
    :icon="GitCommitHorizontal"
    :width="760"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="commit">
      <p v-if="loading" class="commit__state">加载中…</p>
      <p v-else-if="error" class="commit__state is-error">{{ error }}</p>

      <template v-else-if="detail">
        <div class="commit__meta">
          <span class="commit__sha">{{ detail.sha.slice(0, 10) }}</span>
          <span>{{ detail.author }}</span>
          <span>{{ formatRelativeTime(detail.date) }}</span>
          <span class="commit__stat-add">+{{ detail.stats.additions }}</span>
          <span class="commit__stat-del">-{{ detail.stats.deletions }}</span>
          <a
            v-if="detail.html_url"
            class="commit__link"
            :href="detail.html_url"
            target="_blank"
            rel="noopener noreferrer"
          >
            在 Gitea 打开
          </a>
        </div>
        <pre v-if="detail.message" class="commit__message">{{ detail.message }}</pre>

        <div class="commit__files">
          <div v-for="file in detail.files" :key="file.filename" class="commit__file">
            <div class="commit__file-head">
              <button
                type="button"
                class="commit__file-name"
                @click="emit('select-file', file.filename)"
              >
                {{ file.filename }}
              </button>
              <span class="commit__stat-add">+{{ file.additions }}</span>
              <span class="commit__stat-del">-{{ file.deletions }}</span>
            </div>
            <PatchView v-if="file.patch" :patch="file.patch" />
            <p v-else class="commit__state">该文件为二进制或无文本差异</p>
          </div>
        </div>
      </template>
    </div>
  </UiDialog>
</template>

<style scoped>
.commit {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 66vh;
  overflow-y: auto;
}

.commit__state {
  margin: 0;
  padding: 12px 0;
  color: var(--text-muted);
  font-size: 12.5px;
  text-align: center;
}

.commit__state.is-error {
  color: var(--danger);
}

.commit__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  color: var(--text-muted);
  font-size: 12px;
}

.commit__sha {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--text);
}

.commit__stat-add {
  color: var(--success);
  font-size: 11.5px;
}

.commit__stat-del {
  color: var(--danger);
  font-size: 11.5px;
}

.commit__link {
  margin-left: auto;
  color: var(--accent);
  font-size: 11.5px;
  text-decoration: none;
}

.commit__message {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--code-bg);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.commit__files {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.commit__file {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
}

.commit__file-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.commit__file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11.5px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.commit__file-name:hover {
  color: var(--accent);
}
</style>
