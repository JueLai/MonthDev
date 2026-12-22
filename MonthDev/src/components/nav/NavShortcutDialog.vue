<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Folder, Globe, Link2, Plus } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import { directFaviconUrl, faviconApiUrl, hostOf } from '../../api/nav'
import { useNavStore } from '../../stores/nav'
import { useWorkspaceStore } from '../../stores/workspace'
import { useToastStore } from '../../stores/toast'
import type { NavShortcut } from '../../stores/nav'

type Kind = 'link' | 'project'

const props = withDefaults(
  defineProps<{
    visible: boolean
    /** 传入表示编辑，null 表示新建 */
    shortcut?: NavShortcut | null
    /** 新建时预选的文件夹 id（从文件夹弹窗里的「添加」进入时传入） */
    presetFolderId?: string
  }>(),
  { shortcut: null, presetFolderId: '' },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
}>()

const nav = useNavStore()
const workspace = useWorkspaceStore()
const toast = useToastStore()

const kind = ref<Kind>('link')
const title = ref('')
const url = ref('')
const projectId = ref('')
const folderId = ref('')
const error = ref('')

const editing = computed(() => !!props.shortcut)
const projectOptions = computed(() =>
  workspace.projects.map((project) => ({ label: project.name, value: project.id })),
)
const folderOptions = computed(() => [
  { label: '未分组', value: '' },
  ...nav.folders.map((folder) => ({ label: folder.name, value: folder.id })),
])

/** 输入网址时的图标预览：同样走「后端抓取 → 直连 → 首字母」三级回退 */
const previewUrl = computed(() => nav.normalizeUrl(url.value))
const previewHost = computed(() => (previewUrl.value ? hostOf(previewUrl.value) : ''))
const previewStage = ref(0)
watch(previewHost, () => {
  previewStage.value = 0
})
const previewSrc = computed(() =>
  previewStage.value === 0
    ? faviconApiUrl(previewUrl.value)
    : directFaviconUrl(previewHost.value),
)
const previewInitial = computed(() => previewHost.value.slice(0, 1).toUpperCase() || '?')

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return

    const current = props.shortcut
    error.value = ''
    if (current) {
      kind.value = current.projectId ? 'project' : 'link'
      title.value = current.title
      url.value = current.url
      projectId.value = current.projectId
      folderId.value = current.folderId
    } else {
      kind.value = 'link'
      title.value = ''
      url.value = ''
      projectId.value = ''
      folderId.value = props.presetFolderId
    }

    if (!workspace.projects.length && !workspace.loading) workspace.loadProjects()
  },
)

function close(): void {
  emit('update:visible', false)
}

function submit(): void {
  error.value = ''

  if (kind.value === 'project') {
    if (!projectId.value) {
      error.value = '请选择一个项目'
      return
    }
    const duplicated = nav.shortcuts.find(
      (item) => item.projectId === projectId.value && item.id !== props.shortcut?.id,
    )
    if (duplicated) {
      error.value = '这个项目已经在快捷方式里了'
      return
    }
  } else {
    const normalized = nav.normalizeUrl(url.value)
    if (!normalized) {
      error.value = '请输入有效的网址，例如 github.com'
      return
    }
    url.value = normalized
  }

  const payload = {
    title: title.value,
    url: kind.value === 'link' ? url.value : '',
    projectId: kind.value === 'project' ? projectId.value : '',
    folderId: folderId.value,
  }

  if (props.shortcut) {
    nav.updateShortcut(props.shortcut.id, payload)
    toast.success('快捷方式已更新')
  } else {
    nav.addShortcut(payload)
    toast.success('快捷方式已添加')
  }

  close()
}
</script>

<template>
  <UiDialog
    :visible="visible"
    :title="editing ? '编辑快捷方式' : '添加快捷方式'"
    :icon="editing ? Link2 : Plus"
    :width="400"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="nav-dialog">
      <div class="nav-dialog__kinds" role="tablist" aria-label="快捷方式类型">
        <button
          type="button"
          role="tab"
          class="nav-dialog__kind"
          :class="{ 'is-active': kind === 'link' }"
          :aria-selected="kind === 'link'"
          :disabled="editing"
          @click="kind = 'link'"
        >
          <Globe :size="13" />
          外部网址
        </button>
        <button
          type="button"
          role="tab"
          class="nav-dialog__kind"
          :class="{ 'is-active': kind === 'project' }"
          :aria-selected="kind === 'project'"
          :disabled="editing"
          @click="kind = 'project'"
        >
          <Plus :size="13" />
          MonthDev 项目
        </button>
      </div>

      <label v-if="kind === 'link'" class="nav-dialog__field">
        <span class="nav-dialog__label-row">
          <span class="nav-dialog__label">网址</span>
          <span v-if="previewHost" class="nav-dialog__preview">
            <img
              v-if="previewStage < 2"
              :key="previewStage"
              :src="previewSrc"
              alt=""
              @error="previewStage += 1"
            />
            <span v-else class="nav-dialog__preview-letter">{{ previewInitial }}</span>
            <span class="nav-dialog__preview-host">{{ previewHost }}</span>
          </span>
        </span>
        <UiInput v-model="url" placeholder="https://github.com" @keydown.enter="submit" />
      </label>

      <div v-else class="nav-dialog__field">
        <span class="nav-dialog__label">项目</span>
        <UiSelect v-model="projectId" :options="projectOptions" placeholder="选择项目" />
      </div>

      <label class="nav-dialog__field">
        <span class="nav-dialog__label">名称（可选）</span>
        <UiInput v-model="title" placeholder="留空则自动使用网站域名或项目名" @keydown.enter="submit" />
      </label>

      <div class="nav-dialog__field">
        <span class="nav-dialog__label">文件夹</span>
        <UiSelect
          v-model="folderId"
          :options="folderOptions"
          placeholder="未分组"
        />
        <span class="nav-dialog__hint">
          <Folder :size="11" />
          不选则直接显示在导航页顶层
        </span>
      </div>

      <p v-if="error" class="nav-dialog__error">{{ error }}</p>
    </div>

    <template #actions>
      <UiButton variant="ghost" @click="close">取消</UiButton>
      <UiButton variant="primary" @click="submit">{{ editing ? '保存' : '添加' }}</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.nav-dialog {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.nav-dialog__kinds {
  display: flex;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-muted);
}

.nav-dialog__kind {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.nav-dialog__kind:hover:not(:disabled) {
  color: var(--text);
}

.nav-dialog__kind.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-1);
}

.nav-dialog__kind:disabled {
  cursor: default;
  opacity: 0.55;
}

.nav-dialog__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.nav-dialog__label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.nav-dialog__label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.nav-dialog__preview {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  color: var(--text-subtle);
  font-size: 12px;
}

.nav-dialog__preview img,
.nav-dialog__preview-letter {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 4px;
  background: var(--surface);
  font-size: 10px;
  font-weight: 600;
  object-fit: contain;
}

.nav-dialog__preview-host {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-dialog__error {
  color: var(--danger);
  font-size: 12px;
}

.nav-dialog__hint {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-subtle);
  font-size: 12px;
}

@media (prefers-reduced-motion: reduce) {
  .nav-dialog__kind {
    transition: none;
  }
}
</style>
