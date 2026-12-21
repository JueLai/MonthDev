<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import MarkdownIt from 'markdown-it'
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  File as FileIcon,
  FileText,
  Folder,
  FolderUp,
  GitCommitHorizontal,
  History,
  LoaderCircle,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiSearch from '../ui/UiSearch.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import { mermaidPlugin } from '../../utils/markdownMermaid'
import { useMermaidRender } from '../../utils/mermaid'
import {
  deleteGiteaFile,
  fetchGiteaContents,
  fetchGiteaContentsMeta,
  fetchGiteaRepo,
  fetchGiteaRepoLanguages,
  giteaArchiveUrl,
  giteaRawFileUrl,
  listGiteaBranches,
  listGiteaCommits,
  listGiteaTags,
  uploadGiteaFiles,
  writeGiteaFile,
  type GiteaBranch,
  type GiteaCommit,
  type GiteaDirEntry,
  type GiteaFileContent,
  type GiteaRepo,
} from '../../api/gitea'
import { formatRelativeTime } from '../../utils/time'
import { detectLanguage, languageColor } from '../../utils/language'
import { useToastStore } from '../../stores/toast'
import MonacoEditor from '../editor/MonacoEditor.vue'

const props = defineProps<{
  instance: string
  owner: string
  repo: string
}>()

const emit = defineEmits<{
  (event: 'changed'): void
  (event: 'open-history'): void
}>()

const toast = useToastStore()
const md = new MarkdownIt({ html: false, linkify: true, breaks: true })
mermaidPlugin(md)

const MAX_UPLOAD_FILES = 200
const MAX_UPLOAD_SIZE = 10 * 1024 * 1024

const detail = ref<GiteaRepo | null>(null)
const languages = ref<Record<string, number>>({})
const branches = ref<GiteaBranch[]>([])
const tags = ref<Array<{ name: string; sha: string }>>([])
const refName = ref('')
const path = ref('')
const entries = ref<GiteaDirEntry[]>([])
const file = ref<GiteaFileContent | null>(null)
const latest = ref<GiteaCommit | null>(null)
const commitTotal = ref(0)
const readme = ref<{ name: string; html: string } | null>(null)
/** README 渲染容器，用于把其中的 mermaid 代码块画成图表 */
const readmeBody = ref<HTMLElement | null>(null)
useMermaidRender(readmeBody)

const loading = ref(false)
/** 正在拉取文件内容（含图片），期间按预览态收起 README 与项目信息。 */
const filePending = ref(false)
const error = ref('')
const filter = ref('')

const menu = ref<'plus' | 'code' | ''>('')
const codeMenuRef = ref<HTMLElement | null>(null)
const plusMenuRef = ref<HTMLElement | null>(null)

const editorOpen = ref(false)
const editorPath = ref('')
const editorContent = ref('')
const editorMessage = ref('')
const saving = ref(false)

/** 预览区是否处于编辑态；开启后 Monaco 可修改并保存。 */
const editing = ref(false)
const draft = ref('')
const savingFile = ref(false)

const deleteOpen = ref(false)
const deleteMessage = ref('')
const deleting = ref(false)

const fileInput = ref<HTMLInputElement | null>(null)
const dirInput = ref<HTMLInputElement | null>(null)
const uploadOpen = ref(false)
const uploadMessage = ref('')
const uploading = ref(false)
const pending = ref<Array<{ path: string; content: string; size: number }>>([])

const refOptions = computed(() => [
  ...branches.value.map((branch) => ({ label: branch.name, value: branch.name })),
  ...tags.value.map((tag) => ({ label: `${tag.name}（标签）`, value: tag.name })),
])

const activeTag = computed(() =>
  tags.value.some((tag) => tag.name === refName.value) ? refName.value : '',
)

const segments = computed(() => {
  if (!path.value) return []
  const parts = path.value.split('/')
  return parts.map((name, index) => ({ name, path: parts.slice(0, index + 1).join('/') }))
})

const visibleEntries = computed<GiteaDirEntry[]>(() => {
  const keyword = filter.value.trim().toLowerCase()
  if (!keyword) return entries.value
  return entries.value.filter((entry) => entry.name.toLowerCase().includes(keyword))
})

const pendingSize = computed(() => pending.value.reduce((sum, item) => sum + item.size, 0))

/** 可预览的图片扩展名（浏览器原生支持渲染的格式）。 */
const IMAGE_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'svg',
  'avif',
]

function isImagePath(target: string): boolean {
  const ext = target.split('.').pop()?.toLowerCase() ?? ''
  return IMAGE_EXTENSIONS.includes(ext)
}

const imagePreviewUrl = computed(() => {
  if (!file.value || !isImagePath(file.value.path)) return ''
  return giteaRawFileUrl(props.instance, props.owner, props.repo, file.value.path, refName.value)
})

function formatBytes(value: number): string {
  if (!value) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let size = value
  let index = 0
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024
    index += 1
  }
  return `${size >= 10 || index === 0 ? Math.round(size) : size.toFixed(1)} ${units[index]}`
}

function repoSizeText(): string {
  const kb = Number(detail.value?.size ?? 0)
  return kb ? formatBytes(kb * 1024) : '-'
}

function createdText(): string {
  const created = detail.value?.created_at
  if (!created) return '-'
  return created.slice(0, 10)
}

/** 语言占比明细，按字节数从多到少排列。 */
const languageStats = computed(() => {
  const rows = Object.entries(languages.value).filter(([, bytes]) => bytes > 0)
  const total = rows.reduce((sum, [, bytes]) => sum + bytes, 0)
  if (!total) return []
  return rows
    .sort((left, right) => right[1] - left[1])
    .map(([name, bytes]) => {
      const percent = (bytes / total) * 100
      return {
        name,
        percent,
        percentText: percent < 0.1 ? '<0.1%' : `${percent.toFixed(1).replace(/\.0$/, '')}%`,
        color: languageColor(name),
      }
    })
})

async function loadRepo() {
  try {
    detail.value = await fetchGiteaRepo(props.instance, props.owner, props.repo)
    if (!refName.value) refName.value = detail.value.default_branch || 'main'
    else if (!refOptions.value.some((option) => option.value === refName.value)) {
      refName.value = detail.value.default_branch || 'main'
    }
  } catch (err) {
    error.value = getErrorMessage(err)
  }
}

async function loadBranches() {
  const result = await listGiteaBranches(props.instance, props.owner, props.repo, { pageSize: 100 })
  branches.value = result.items
}

async function loadTags() {
  tags.value = await listGiteaTags(props.instance, props.owner, props.repo).catch(() => [])
}

async function loadLanguages() {
  languages.value = await fetchGiteaRepoLanguages(
    props.instance,
    props.owner,
    props.repo,
  ).catch(() => ({}))
}

async function loadLatest() {
  const result = await listGiteaCommits(props.instance, props.owner, props.repo, {
    pageSize: 1,
    ref: refName.value,
  }).catch(() => null)
  latest.value = result?.items[0] ?? null
  commitTotal.value = result?.total ?? 0
}

async function loadReadme() {
  readme.value = null
  const entry = entries.value.find((item) => /^readme(\.(md|markdown|txt))?$/i.test(item.name))
  if (!entry) return
  try {
    const data = await fetchGiteaContents(props.instance, props.owner, props.repo, entry.path, refName.value)
    if (data.type !== 'file' || data.binary) return
    readme.value = { name: data.name, html: md.render(data.content) }
  } catch {
    readme.value = null
  }
}

async function loadDir(next: string) {
  loading.value = true
  error.value = ''
  try {
    const data = await fetchGiteaContentsMeta(
      props.instance,
      props.owner,
      props.repo,
      next,
      refName.value,
    )
    if (data.type !== 'dir') return
    path.value = next
    file.value = null
    editing.value = false
    entries.value = data.entries
    if (next === '') await loadReadme()
    else readme.value = null
  } catch (err) {
    entries.value = []
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

async function loadFile(target: string) {
  loading.value = true
  filePending.value = true
  error.value = ''
  try {
    const data = await fetchGiteaContents(props.instance, props.owner, props.repo, target, refName.value)
    if (data.type === 'file') {
      file.value = data
      draft.value = data.content
      editing.value = false
    }
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
    filePending.value = false
  }
}

async function reloadAll() {
  await loadRepo()
  await Promise.all([loadBranches(), loadTags(), loadLanguages()])
  await loadLatest()
  await loadDir('')
}

function openEntry(entry: GiteaDirEntry) {
  if (entry.type === 'dir') {
    void loadDir(entry.path)
    return
  }
  void loadFile(entry.path)
}

function backToDir() {
  file.value = null
  editing.value = false
}

function toggleMenu(target: 'plus' | 'code') {
  menu.value = menu.value === target ? '' : target
}

function closeMenu(event: MouseEvent) {
  if (!menu.value) return
  const node = event.target as Node
  if (codeMenuRef.value?.contains(node) || plusMenuRef.value?.contains(node)) return
  menu.value = ''
}

async function copyText(text: string) {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    toast.success('已复制')
  } catch {
    toast.error('复制失败，请手动选择复制')
  }
}

function downloadArchive() {
  window.location.href = giteaArchiveUrl(props.instance, props.owner, props.repo, refName.value)
}

function openCreate() {
  menu.value = ''
  editorPath.value = path.value ? `${path.value}/` : ''
  editorContent.value = ''
  editorMessage.value = ''
  editorOpen.value = true
}

async function submitEditor() {
  const target = editorPath.value.trim()
  if (!target || saving.value) return

  saving.value = true
  try {
    await writeGiteaFile(props.instance, props.owner, props.repo, {
      path: target,
      content: editorContent.value,
      message: editorMessage.value,
      branch: refName.value,
      sha: '',
    })
    toast.success('文件已创建')
    editorOpen.value = false
    await Promise.all([loadLatest(), loadDir(path.value)])
    emit('changed')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    saving.value = false
  }
}

/** 保存 Monaco 预览区里修改后的文件内容。 */
async function saveDraft() {
  if (!file.value || savingFile.value) return

  savingFile.value = true
  try {
    await writeGiteaFile(props.instance, props.owner, props.repo, {
      path: file.value.path,
      content: draft.value,
      message: `更新 ${file.value.path}`,
      branch: refName.value,
      sha: file.value.sha,
    })
    toast.success('文件已更新')
    editing.value = false
    await Promise.all([loadLatest(), loadFile(file.value.path)])
    emit('changed')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    savingFile.value = false
  }
}

function openDelete() {
  if (!file.value) return
  deleteMessage.value = `删除 ${file.value.path}`
  deleteOpen.value = true
}

async function submitDelete() {
  if (!file.value || deleting.value) return

  deleting.value = true
  try {
    await deleteGiteaFile(props.instance, props.owner, props.repo, {
      path: file.value.path,
      message: deleteMessage.value,
      branch: refName.value,
      sha: file.value.sha,
    })
    toast.success('文件已删除')
    deleteOpen.value = false
    file.value = null
    await Promise.all([loadLatest(), loadDir(path.value)])
    emit('changed')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    deleting.value = false
  }
}

async function fileToBase64(item: File): Promise<string> {
  const buffer = new Uint8Array(await item.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < buffer.length; index += chunk) {
    binary += String.fromCharCode(...buffer.subarray(index, index + chunk))
  }
  return btoa(binary)
}

function pickFiles() {
  menu.value = ''
  fileInput.value?.click()
}

function pickFolder() {
  menu.value = ''
  dirInput.value?.click()
}

async function onPicked(event: Event, directory: boolean) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length) return
  if (files.length > MAX_UPLOAD_FILES) {
    toast.error(`一次最多上传 ${MAX_UPLOAD_FILES} 个文件`)
    return
  }

  const prefix = path.value ? `${path.value}/` : ''
  const items: Array<{ path: string; content: string; size: number }> = []
  for (const item of files) {
    const relative = directory
      ? (item as File & { webkitRelativePath?: string }).webkitRelativePath || item.name
      : item.name
    if (item.size > MAX_UPLOAD_SIZE) {
      toast.error(`${relative} 超过 ${formatBytes(MAX_UPLOAD_SIZE)}，已跳过`)
      continue
    }
    items.push({ path: `${prefix}${relative}`, content: await fileToBase64(item), size: item.size })
  }
  if (!items.length) return

  pending.value = items
  uploadMessage.value = `上传 ${items.length} 个文件`
  uploadOpen.value = true
}

async function submitUpload() {
  if (!pending.value.length || uploading.value) return

  uploading.value = true
  try {
    const result = await uploadGiteaFiles(props.instance, props.owner, props.repo, {
      branch: refName.value,
      message: uploadMessage.value.trim(),
      files: pending.value.map((item) => ({ path: item.path, content: item.content })),
    })
    toast.success(`已提交 ${result.sha.slice(0, 7)}（${result.files} 个文件）`)
    uploadOpen.value = false
    pending.value = []
    await Promise.all([loadLatest(), loadDir(path.value)])
    emit('changed')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    uploading.value = false
  }
}

async function openPath(target: string) {
  filePending.value = true
  const data = await fetchGiteaContents(
    props.instance,
    props.owner,
    props.repo,
    target,
    refName.value,
  )
    .catch(() => null)
    .finally(() => {
      filePending.value = false
    })
  if (!data) return
  if (data.type === 'dir') {
    await loadDir(data.path)
    return
  }
  const parts = data.path.split('/')
  parts.pop()
  const parent = parts.join('/')
  if (parent !== path.value) await loadDir(parent)
  file.value = data
  draft.value = data.content
  editing.value = false
}

watch(
  () => [props.instance, props.owner, props.repo] as const,
  () => {
    refName.value = ''
    path.value = ''
    file.value = null
    readme.value = null
    void reloadAll()
  },
  { immediate: true },
)

watch(refName, () => {
  path.value = ''
  file.value = null
  void loadLatest()
  void loadDir('')
})

onMounted(() => {
  document.addEventListener('click', closeMenu)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', closeMenu)
})

defineExpose({ reload: () => loadDir(path.value), openPath, currentRef: refName })
</script>

<template>
  <div class="code-view">
    <div class="code-view__toolbar">
      <UiSelect v-model="refName" :options="refOptions" class="code-view__branch" />
      <span v-if="activeTag" class="code-view__tag">{{ activeTag }}</span>
      <span class="code-view__spacer" />

      <div ref="plusMenuRef" class="code-view__menu">
        <UiButton variant="secondary" size="sm" title="添加文件" @click="toggleMenu('plus')">
          <Plus :size="13" />
          <ChevronDown :size="12" />
        </UiButton>
        <div v-if="menu === 'plus'" class="code-view__pop">
          <button type="button" class="code-view__pop-item" @click="openCreate">
            <FileIcon :size="13" />
            新建文件
          </button>
          <button type="button" class="code-view__pop-item" @click="pickFiles">
            <Upload :size="13" />
            上传文件
          </button>
          <button type="button" class="code-view__pop-item" @click="pickFolder">
            <FolderUp :size="13" />
            上传文件夹
          </button>
        </div>
      </div>

      <UiSearch v-model="filter" placeholder="查找文件" class="code-view__search" />

      <div ref="codeMenuRef" class="code-view__menu">
        <UiButton variant="primary" size="sm" @click="toggleMenu('code')">
          代码
          <ChevronDown :size="12" />
        </UiButton>
        <div v-if="menu === 'code'" class="code-view__pop is-wide">
          <p class="code-view__pop-title">使用 SSH 克隆</p>
          <div class="code-view__copy">
            <code>{{ detail?.ssh_url || '未配置 SSH 地址' }}</code>
            <button type="button" class="code-view__icon" @click="copyText(detail?.ssh_url ?? '')">
              <Copy :size="12" />
            </button>
          </div>
          <p class="code-view__pop-title">使用 HTTPS 克隆</p>
          <div class="code-view__copy">
            <code>{{ detail?.clone_url || '未配置 HTTPS 地址' }}</code>
            <button type="button" class="code-view__icon" @click="copyText(detail?.clone_url ?? '')">
              <Copy :size="12" />
            </button>
          </div>
          <p class="code-view__pop-title">下载源代码</p>
          <div class="code-view__downloads">
            <button type="button" class="code-view__pop-item" @click="downloadArchive">
              <Download :size="13" />
              zip
            </button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="latest" class="code-view__commit">
      <GitCommitHorizontal :size="14" class="code-view__commit-icon" />
      <span class="code-view__commit-msg">{{ latest.message }}</span>
      <span class="code-view__commit-meta">
        {{ latest.author }} · {{ formatRelativeTime(latest.date) }}
      </span>
      <code class="code-view__sha">{{ latest.sha.slice(0, 7) }}</code>
      <button type="button" class="code-view__history" @click="emit('open-history')">
        <History :size="12" />
        历史
      </button>
    </div>

    <p v-if="error" class="code-view__error">{{ error }}</p>

    <div class="code-view__split">
      <div class="code-view__main">
        <div class="code-view__crumbs">
          <button type="button" class="code-view__crumb" @click="loadDir('')">{{ repo }}/</button>
          <template v-for="segment in segments" :key="segment.path">
            <ChevronRight :size="11" class="code-view__sep" />
            <button type="button" class="code-view__crumb" @click="loadDir(segment.path)">
              {{ segment.name }}
            </button>
          </template>
        </div>

        <template v-if="file">
          <div class="code-view__file-bar">
            <UiButton variant="secondary" size="sm" @click="backToDir">
              <ArrowLeft :size="12" />
              返回列表
            </UiButton>
            <span class="code-view__file-name">{{ file.path }}</span>
            <span class="code-view__file-size">{{ formatBytes(file.size) }}</span>
            <span class="code-view__spacer" />
            <template v-if="!imagePreviewUrl && !file.binary">
              <label class="code-view__switch">
                <input v-model="editing" type="checkbox" class="code-view__switch-input" />
                <span class="code-view__switch-track">
                  <span class="code-view__switch-knob" />
                </span>
                编辑
              </label>
              <UiButton
                v-if="editing"
                variant="primary"
                size="sm"
                :loading="savingFile"
                @click="saveDraft"
              >
                保存
              </UiButton>
            </template>
            <UiButton variant="ghost" size="sm" @click="openDelete">
              <Trash2 :size="12" />
              删除
            </UiButton>
          </div>
          <template v-if="imagePreviewUrl">
            <div class="code-view__image-frame">
              <img class="code-view__image" :src="imagePreviewUrl" :alt="file.path" />
            </div>
          </template>
          <p v-else-if="file.binary" class="code-view__state">该文件为二进制内容，暂不支持预览</p>
          <template v-else>
            <p v-if="file.truncated" class="code-view__state">文件较大，仅显示前 400KB</p>
            <div class="code-view__editor">
              <MonacoEditor
                v-model="draft"
                :path="file.path"
                :language="detectLanguage(file.path)"
                :scope="`${props.instance}/${props.owner}/${props.repo}`"
                :read-only="!editing"
              />
            </div>
          </template>
        </template>

        <template v-else>
          <p v-if="loading" class="code-view__state">
            <LoaderCircle :size="13" class="code-view__spin" />
            加载中…
          </p>
          <p v-else-if="!visibleEntries.length" class="code-view__state">空目录</p>
          <div v-else class="code-view__list">
            <table class="code-view__table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>最后提交</th>
                  <th class="is-side">最后更新</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="entry in visibleEntries"
                  :key="entry.path"
                  class="code-view__row"
                  @click="openEntry(entry)"
                >
                  <td class="code-view__name">
                    <Folder
                      v-if="entry.type === 'dir'"
                      :size="13"
                      class="code-view__entry-icon"
                    />
                    <FileIcon v-else :size="13" class="code-view__entry-icon" />
                    {{ entry.name }}
                  </td>
                  <td class="code-view__commit-cell">
                    {{ entry.last_commit?.message || '-' }}
                  </td>
                  <td class="is-side">
                    {{ entry.last_commit?.date ? formatRelativeTime(entry.last_commit.date) : '-' }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>

        <section v-if="readme && !file && !filePending" class="code-view__readme">
          <header class="code-view__readme-head">
            <FileText :size="13" />
            {{ readme.name }}
          </header>
          <div ref="readmeBody" class="code-view__markdown" v-html="readme.html" />
        </section>
      </div>

      <aside v-if="!file && !filePending" class="code-view__aside">
        <p class="code-view__aside-title">项目信息</p>
        <div class="code-view__facts">
          <div class="code-view__fact"><span>提交</span><strong>{{ commitTotal }}</strong></div>
          <div class="code-view__fact"><span>分支</span><strong>{{ branches.length }}</strong></div>
          <div class="code-view__fact"><span>标签</span><strong>{{ tags.length }}</strong></div>
          <div class="code-view__fact code-view__fact--block">
            <span>语言</span>
            <div v-if="languageStats.length" class="code-view__languages">
              <div class="code-view__language-bar">
                <span
                  v-for="item in languageStats"
                  :key="item.name"
                  :style="{ width: `${item.percent}%`, background: item.color }"
                  :title="`${item.name} ${item.percentText}`"
                />
              </div>
              <div class="code-view__language-legend">
                <div v-for="item in languageStats" :key="item.name" class="code-view__language-item">
                  <i :style="{ background: item.color }" />
                  <span class="code-view__language-name">{{ item.name }}</span>
                  <span class="code-view__language-percent">{{ item.percentText }}</span>
                </div>
              </div>
            </div>
            <strong v-else>{{ detail?.language || '-' }}</strong>
          </div>
          <div class="code-view__fact"><span>大小</span><strong>{{ repoSizeText() }}</strong></div>
          <div class="code-view__fact"><span>创建于</span><strong>{{ createdText() }}</strong></div>
          <div class="code-view__fact code-view__fact--block">
            <span>描述</span>
            <strong>{{ detail?.description || '-' }}</strong>
          </div>
        </div>
        <div class="code-view__aside-actions">
          <button type="button" class="code-view__aside-action" @click="reloadAll">
            <RefreshCw :size="12" />
            刷新
          </button>
          <a
            v-if="detail?.html_url"
            class="code-view__aside-action"
            :href="detail.html_url"
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink :size="12" />
            Gitea 中打开
          </a>
        </div>
      </aside>
    </div>

    <UiDialog
      v-model:visible="editorOpen"
      title="新建文件"
      :icon="FileIcon"
      :width="760"
    >
      <div class="code-view__form">
        <label class="code-view__field">
          <span>文件路径</span>
          <UiInput v-model="editorPath" placeholder="例如 src/index.ts" />
        </label>
        <label class="code-view__field">
          <span>文件内容</span>
          <UiTextarea v-model="editorContent" :rows="14" placeholder="文件内容" />
        </label>
        <label class="code-view__field">
          <span>提交说明</span>
          <UiInput v-model="editorMessage" placeholder="留空自动生成" />
        </label>
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="editorOpen = false">取消</UiButton>
        <UiButton
          variant="primary"
          :loading="saving"
          :disabled="!editorPath.trim()"
          @click="submitEditor"
        >
          提交
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="deleteOpen" title="删除文件" :icon="Trash2" :width="480">
      <div class="code-view__form">
        <p class="code-view__hint">
          将删除 <strong>{{ file?.path }}</strong> 并生成一次提交。
        </p>
        <label class="code-view__field">
          <span>提交说明</span>
          <UiInput v-model="deleteMessage" placeholder="留空自动生成" />
        </label>
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="deleteOpen = false">取消</UiButton>
        <UiButton variant="primary" :loading="deleting" @click="submitDelete">删除</UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="uploadOpen" title="上传到仓库" :icon="Upload" :width="520">
      <div class="code-view__form">
        <p class="code-view__hint">
          {{ pending.length }} 个文件，共 {{ formatBytes(pendingSize) }}，将提交到
          <strong>{{ refName }}</strong>
          <template v-if="path"> 的 <strong>{{ path }}</strong> 目录</template>
        </p>
        <label class="code-view__field">
          <span>提交说明</span>
          <UiInput v-model="uploadMessage" placeholder="留空自动生成" />
        </label>
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="uploadOpen = false">取消</UiButton>
        <UiButton variant="primary" :loading="uploading" @click="submitUpload">上传</UiButton>
      </template>
    </UiDialog>

    <input ref="fileInput" type="file" multiple hidden @change="onPicked($event, false)" />
    <input ref="dirInput" type="file" webkitdirectory hidden @change="onPicked($event, true)" />
  </div>
</template>

<style scoped>
.code-view {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  padding: 10px 12px 16px;
}

.code-view__toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.code-view__branch {
  min-width: 200px;
}

.code-view__branch :deep(.ui-select__trigger) {
  height: 28px;
  font-size: 12.5px;
}

.code-view__tag {
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text-muted);
  font-size: 11px;
}

.code-view__spacer {
  flex: 1;
}

.code-view__menu {
  position: relative;
}

.code-view__search {
  width: 180px;
}

.code-view__pop {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 20;
  min-width: 180px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
}

.code-view__pop.is-wide {
  min-width: 300px;
  padding: 8px;
}

.code-view__pop-title {
  margin: 6px 4px 4px;
  color: var(--text-subtle);
  font-size: 11px;
}

.code-view__pop-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.code-view__pop-item:hover {
  background: var(--surface-hover);
}

.code-view__copy {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 4px 4px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface-muted);
}

.code-view__copy code {
  flex: 1;
  overflow: hidden;
  color: var(--text-muted);
  font-family: var(--font-mono, monospace);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.code-view__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.code-view__icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.code-view__downloads {
  display: flex;
  gap: 4px;
}

.code-view__commit {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.code-view__commit-icon {
  flex-shrink: 0;
  color: var(--text-subtle);
}

.code-view__commit-msg {
  overflow: hidden;
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.code-view__commit-meta {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11.5px;
}

.code-view__sha {
  flex-shrink: 0;
  padding: 1px 5px;
  border: 1px solid var(--border);
  border-radius: 3px;
  color: var(--text-muted);
  font-family: var(--font-mono, monospace);
  font-size: 11px;
}

.code-view__history {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  margin-left: auto;
  padding: 3px 7px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.code-view__history:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.code-view__error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}

.code-view__split {
  display: flex;
  flex: 1;
  gap: 12px;
  align-items: stretch;
  min-height: 0;
}

.code-view__main {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
}

.code-view__crumbs {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  flex-wrap: wrap;
}

.code-view__crumb {
  padding: 2px 4px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--accent-text);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.code-view__crumb:hover {
  background: var(--surface-hover);
}

.code-view__sep {
  color: var(--text-subtle);
}

.code-view__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.code-view__list {
  /* 最多显示 15 行文件 + 表头，超出后列表内部滚动 */
  flex-shrink: 0;
  max-height: calc(15 * 30px + 30px);
  overflow-y: auto;
}

.code-view__table th {
  height: 30px;
  padding: 0 8px;
  border-bottom: 1px solid var(--border);
  color: var(--text-subtle);
  font-size: 11.5px;
  font-weight: 500;
  text-align: left;
}

.code-view__table td {
  height: 30px;
  padding: 0 8px;
  border-bottom: 1px solid var(--border);
}

.code-view__row {
  cursor: pointer;
}

.code-view__row:hover {
  background: var(--surface-hover);
}

.code-view__name {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
}

.code-view__entry-icon {
  flex-shrink: 0;
  color: var(--text-subtle);
}

.code-view__commit-cell {
  overflow: hidden;
  max-width: 360px;
  color: var(--text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.code-view__table .is-side {
  width: 110px;
  color: var(--text-subtle);
  white-space: nowrap;
}

.code-view__state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 0;
  padding: 20px 8px;
  color: var(--text-subtle);
  font-size: 12px;
}

.code-view__spin {
  animation: code-view-spin 800ms linear infinite;
}

@keyframes code-view-spin {
  to {
    transform: rotate(360deg);
  }
}

.code-view__file-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.code-view__file-name {
  font-size: 12.5px;
}

.code-view__file-size {
  color: var(--text-subtle);
  font-size: 11.5px;
}

.code-view__editor {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
}

.code-view__switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
}

.code-view__switch-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.code-view__switch-track {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 28px;
  height: 16px;
  padding: 2px;
  border-radius: 8px;
  background: var(--border-strong);
  transition: background-color 150ms ease;
}

.code-view__switch-knob {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fff;
  transition: transform 150ms ease;
}

.code-view__switch-input:checked + .code-view__switch-track {
  background: var(--accent);
}

.code-view__switch-input:checked + .code-view__switch-track .code-view__switch-knob {
  transform: translateX(12px);
}

.code-view__image-frame {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  max-height: 460px;
  overflow: auto;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface-muted);
}

.code-view__image {
  display: block;
  max-width: 100%;
  max-height: 440px;
  object-fit: contain;
}

.code-view__aside {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 240px;
  flex-shrink: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.code-view__aside-title {
  margin: 0;
  color: var(--text-subtle);
  font-size: 11.5px;
}

.code-view__facts {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.code-view__fact {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.code-view__fact span {
  color: var(--text-muted);
}

.code-view__fact--block {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}

.code-view__fact--block strong {
  color: var(--text);
  font-weight: 400;
  line-height: 1.6;
  word-break: break-word;
}

.code-view__languages {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  margin-top: 4px;
}

.code-view__language-bar {
  display: flex;
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--border);
}

.code-view__language-legend {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 10px;
}

.code-view__language-item {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-size: 11.5px;
}

.code-view__language-item i {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
}

.code-view__language-item span {
  color: var(--text);
}

.code-view__language-item .code-view__language-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.code-view__language-item .code-view__language-percent {
  margin-left: auto;
  color: var(--text-muted);
  flex-shrink: 0;
}

.code-view__aside-actions {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}

.code-view__aside-action {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.code-view__aside-action:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.code-view__readme {
  flex-shrink: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.code-view__readme-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-muted);
  font-size: 12px;
}

.code-view__markdown {
  overflow-x: auto;
  padding: 12px 14px;
  color: var(--text);
  font-size: 13px;
  line-height: 1.7;
}

.code-view__markdown :deep(h1),
.code-view__markdown :deep(h2),
.code-view__markdown :deep(h3) {
  margin: 12px 0 6px;
  font-size: 15px;
}

.code-view__markdown :deep(h1:first-child) {
  margin-top: 0;
}

.code-view__markdown :deep(p) {
  margin: 6px 0;
}

.code-view__markdown :deep(ul),
.code-view__markdown :deep(ol) {
  margin: 6px 0;
  padding-left: 20px;
}

.code-view__markdown :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-muted);
  font-family: var(--font-mono, monospace);
  font-size: 12px;
}

.code-view__markdown :deep(pre) {
  overflow-x: auto;
  padding: 10px;
  border-radius: 4px;
  background: var(--surface-muted);
}

.code-view__markdown :deep(pre code) {
  padding: 0;
  background: transparent;
}

.code-view__markdown :deep(a) {
  color: var(--accent-text);
}

.code-view__markdown :deep(table) {
  border-collapse: collapse;
}

.code-view__markdown :deep(th),
.code-view__markdown :deep(td) {
  padding: 4px 8px;
  border: 1px solid var(--border);
}

.code-view__form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.code-view__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}

.code-view__field > span {
  color: var(--text-muted);
}

.code-view__hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}
</style>
