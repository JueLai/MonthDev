<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import UiButton from '../ui/UiButton.vue'
import { fetchGitignore } from '../../api/git'
import { getErrorMessage } from '../../api/client'
import { useVersionStore } from '../../stores/version'

const props = withDefaults(
  defineProps<{
    projectId: string
    repo: string
    saving?: boolean
  }>(),
  {
    saving: false,
  },
)

const version = useVersionStore()

const path = computed(() => (props.repo ? `${props.repo}/.gitignore` : '.gitignore'))
const draft = ref('')
const baseline = ref('')
const loading = ref(false)
const loadError = ref('')

const dirty = computed(() => draft.value !== baseline.value)

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const data = await fetchGitignore(props.projectId, path.value)
    draft.value = data.content
    baseline.value = data.content
  } catch (err) {
    loadError.value = getErrorMessage(err)
    draft.value = ''
    baseline.value = ''
  } finally {
    loading.value = false
  }
}

watch(() => [props.projectId, props.repo], load, { immediate: true })

function save() {
  if (!dirty.value || props.saving || loading.value) return
  version.saveGitignore(path.value, draft.value).then((result) => {
    if (!result) return
    draft.value = result.content
    baseline.value = result.content
  })
}
</script>

<template>
  <section class="ignore">
    <header class="ignore__head">
      <span class="ignore__title">.gitignore</span>
      <span class="ignore__path" :title="path">{{ repo || '项目根目录' }}</span>
      <span v-if="dirty" class="ignore__state">未保存</span>
    </header>

    <div class="ignore__editor">
      <div v-if="loading" class="ignore__hint">加载中…</div>
      <div v-else-if="loadError" class="ignore__hint">{{ loadError }}</div>
      <textarea
        v-else
        v-model="draft"
        class="ignore__code"
        spellcheck="false"
        placeholder="每行一条忽略规则，例如 node_modules/"
        @keydown.ctrl.s.prevent="save"
        @keydown.meta.s.prevent="save"
      />
    </div>

    <footer class="ignore__foot">
      <span class="ignore__tip">
        {{ dirty ? '有未保存的修改' : '可直接编辑，Ctrl + S 保存' }}
      </span>
      <UiButton
        variant="primary"
        size="sm"
        :disabled="!dirty || saving || loading || Boolean(loadError)"
        :loading="saving"
        @click="save"
      >
        保存
      </UiButton>
    </footer>
  </section>
</template>

<style scoped>
.ignore {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.ignore__head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  height: 40px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
}

.ignore__title {
  flex-shrink: 0;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.ignore__path {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ignore__state {
  flex-shrink: 0;
  margin-left: auto;
  padding: 0 5px;
  border-radius: 8px;
  background: rgba(183, 110, 0, 0.12);
  color: var(--warning);
  font-size: 10px;
  line-height: 16px;
}

.ignore__editor {
  display: flex;
  flex: 1;
  min-height: 0;
  padding: 10px 12px;
}

.ignore__hint {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--text-subtle);
  font-size: 12px;
}

.ignore__code {
  flex: 1;
  width: 100%;
  box-sizing: border-box;
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface-muted);
  color: var(--text);
  font-family: ui-monospace, Consolas, 'PingFang SC', monospace;
  font-size: 13px;
  line-height: 1.65;
  resize: none;
  tab-size: 2;
}

.ignore__code::placeholder {
  color: var(--text-subtle);
}

.ignore__code:hover {
  border-color: var(--border-strong);
}

.ignore__code:focus {
  outline: none;
  border-color: var(--accent);
  background: var(--surface);
}

.ignore__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
  padding: 8px 12px 10px;
  border-top: 1px solid var(--border);
}

.ignore__tip {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
