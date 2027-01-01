<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Bot, ChevronDown, Compass, Database, GitBranch } from 'lucide-vue-next'
import IdeSettingsButton from '../ui/IdeSettingsButton.vue'
import ThemeToggle from '../ui/ThemeToggle.vue'
import ProjectManagerDialog from '../workspace/ProjectManagerDialog.vue'
import { useWorkspaceStore } from '../../stores/workspace'
import type { Project } from '../../api/types'

/**
 * 统一顶栏外壳：WorkspaceLayout（全局页面）与 WorkBenchView（项目内）共用同一条顶栏。
 *
 * 左侧固定为当前项目名（+ 全局导航）；进入项目后由调用方通过插槽追加项目上下文：
 *   #context  项目模块 tab（代码/文档/测试/终端）
 *   #actions  项目专属按钮（布局开关、自举徽标、重启后端…）
 * 右侧的设置齿轮与主题切换由顶栏自己渲染，保证两处入口位置一致。
 *
 * 「项目管理」也收在顶栏：点当前项目名开弹窗（项目页已退役，弹窗才是入口）。
 *
 * translucent：导航页的磨砂渐隐（壁纸从顶栏背后透出）。
 */
const props = defineProps<{ translucent?: boolean }>()
const route = useRoute()
const router = useRouter()
const workspace = useWorkspaceStore()
const logoUrl = `${import.meta.env.BASE_URL}favicon.svg`

const globalNav = [
  { label: '导航', name: 'nav', to: '/nav', icon: Compass },
  { label: 'Agent', name: 'agents', to: '/agents', icon: Bot },
  { label: '数据库', name: 'database', to: '/database', icon: Database },
  { label: 'Gitea', name: 'gitea', to: '/gitea', icon: GitBranch },
]

/** 顶栏显示的项目：项目内看当前项目，全局页面看「上次打开的项目」 */
const currentProjectId = computed(() => {
  const param = route.name === 'workbench' ? route.params.projectId : ''
  const id = typeof param === 'string' && param ? param : workspace.lastProjectId
  return id
})

const currentProject = computed(() => workspace.projectById(currentProjectId.value) ?? null)
const currentProjectName = computed(() => currentProject.value?.name ?? '项目管理')
/** 项目自己设了 logo 就用它，没设就用 MonthDev 的 logo 兜底 */
const currentProjectLogo = computed(() => currentProject.value?.logo_url || logoUrl)

function openManager() {
  workspace.openProjectManager()
}

/** 弹窗里选了个项目：跳过去（已在那个项目里就只关弹窗） */
function handleManagerSelect(project: Project) {
  workspace.closeProjectManager()
  workspace.rememberProject(project.id)
  if (route.name === 'workbench' && route.params.projectId === project.id) return
  void router.push({ name: 'workbench', params: { projectId: project.id } })
}

onMounted(() => {
  // 顶栏要显示项目名/logo，进任何页面都先把项目列表拿到
  if (!workspace.projects.length) void workspace.loadProjects()
})
</script>

<template>
  <header class="app-header" :class="{ 'is-translucent': props.translucent }">
    <div class="app-header__left">
      <!-- 当前项目 + 项目管理入口（顶栏最左侧就是项目，不再放 MonthDev 品牌区） -->
      <button
        type="button"
        class="app-header__project"
        :title="`${currentProjectName} · 点击打开项目管理`"
        :aria-label="`当前项目：${currentProjectName}，点击打开项目管理`"
        @click="openManager"
      >
        <img class="app-header__project-logo" :src="currentProjectLogo" alt="" width="18" height="18" />
        <span class="app-header__project-name">{{ currentProjectName }}</span>
        <ChevronDown :size="12" class="app-header__project-caret" />
      </button>

      <span class="app-header__divider" aria-hidden="true" />

      <nav class="app-header__nav" aria-label="主导航">
        <RouterLink
          v-for="item in globalNav"
          :key="item.name"
          :to="item.to"
          class="app-header__nav-item"
          :class="{ 'is-active': route.name === item.name }"
        >
          <component :is="item.icon" :size="14" />
          {{ item.label }}
        </RouterLink>
      </nav>

      <!-- 项目上下文：进入项目后追加（项目模块 tab），与全局导航之间的间距跟导航项一致 -->
      <div v-if="$slots.context" class="app-header__context">
        <slot name="context" />
      </div>
    </div>

    <div class="app-header__right">
      <slot name="actions" />
      <IdeSettingsButton :solid="props.translucent" />
      <ThemeToggle :class="{ 'is-solid': props.translucent }" />
      <slot name="back" />
    </div>

    <ProjectManagerDialog
      :visible="workspace.managerOpen"
      :current-project-id="currentProjectId"
      @update:visible="workspace.managerOpen = $event"
      @select="handleManagerSelect"
    />
  </header>
</template>

<style scoped>
.app-header {
  position: relative;
  z-index: 10;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  height: 42px;
  padding: 0 16px;
  background: var(--banner-bg);
  border-bottom: 1px solid var(--banner-border);
  box-shadow: var(--banner-shadow);
}

/*
 * 导航页专用：顶栏半透明磨砂，并且从左到右渐隐（右侧完全透明）。
 *
 * 磨砂层放在 ::before 上：这样 mask-image 只让「底色 + 模糊 + 分隔线」一起渐隐，
 * 而导航项、右侧的主题切换按钮在渐隐区里仍然完全可见（它们不在伪元素里）。
 */
.app-header.is-translucent {
  background: transparent;
  border-bottom-color: transparent;
  box-shadow: none;
}

.app-header.is-translucent::before {
  content: '';
  position: absolute;
  inset: 0;
  /* header 自己带 z-index 会创建层叠上下文，-1 仍在其内部、位于内容之下 */
  z-index: -1;
  /**
   * 左侧 100% 不透明（盖住导航项背后的壁纸，保证文字清晰），
   * 到 62% 处开始向右淡出，最右侧完全透明露出壁纸。
   */
  background: linear-gradient(
    90deg,
    var(--banner-bg-fade) 0%,
    var(--banner-bg-fade) 62%,
    transparent 100%
  );
  border-bottom: 1px solid var(--banner-border-fade);
  -webkit-backdrop-filter: blur(14px) saturate(1.4);
  backdrop-filter: blur(14px) saturate(1.4);
  /* 让上面这层（含模糊与分隔线）随底色一起向右淡出 */
  -webkit-mask-image: linear-gradient(90deg, #000 0%, #000 62%, transparent 100%);
  mask-image: linear-gradient(90deg, #000 0%, #000 62%, transparent 100%);
  pointer-events: none;
}

.app-header__left {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

/* 左侧 flex 的 4px 间距减去 2px，让项目 tab 与全局导航之间只剩 2px（与导航项间距一致） */
.app-header__context {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  margin-left: -2px;
}

/* 当前项目名：顶栏最左侧的项目入口，点开是项目管理弹窗 */
.app-header__project {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  max-width: 220px;
  height: 26px;
  padding: 0 6px 0 4px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--banner-text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.app-header__project:hover {
  background: var(--banner-surface);
}

.app-header__project:focus-visible {
  outline: 1px solid var(--banner-focus);
  outline-offset: -1px;
}

.app-header__project-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-header__project-caret {
  flex-shrink: 0;
  color: var(--banner-text-muted);
}

.app-header__project-logo {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border: 1px solid var(--banner-logo-border);
  border-radius: 4px;
  background: var(--banner-logo-bg);
  box-shadow: var(--banner-logo-shadow);
  object-fit: cover;
}

.app-header__divider {
  flex-shrink: 0;
  width: 1px;
  height: 16px;
  background: var(--banner-divider);
}

.app-header__nav {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.app-header__nav::-webkit-scrollbar {
  display: none;
}

.app-header__nav-item {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border-radius: 4px;
  color: var(--banner-text-muted);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    box-shadow 150ms ease;
}

.app-header__nav-item:hover {
  background: var(--banner-surface);
  color: var(--banner-text);
}

.app-header__nav-item.is-active {
  background: var(--banner-surface-strong);
  color: var(--banner-surface-strong-text);
  box-shadow: var(--banner-surface-strong-shadow);
}

.app-header__nav-item:focus-visible {
  outline: 1px solid var(--banner-focus);
  outline-offset: -1px;
}

.app-header__right {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

/* 导航页的顶栏右侧是透明的，图标直接浮在壁纸上会看不清：给一个不透明的圆角底。
   子组件根元素会带上父组件的 scoped 属性，所以能直接选中。 */
.app-header .theme-toggle.is-solid {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-muted);
}

.app-header .theme-toggle.is-solid:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
  color: var(--text);
}

@media (max-width: 720px) {
  .app-header__divider {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .app-header__nav-item,
  .app-header__project {
    transition: none;
  }
}
</style>
