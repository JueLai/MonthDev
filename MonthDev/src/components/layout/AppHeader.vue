<script setup lang="ts">
import { computed, onMounted } from 'vue'
import type { Component } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  Bot,
  ChevronDown,
  Code2,
  Compass,
  Database,
  FileText,
  FlaskConical,
  GitBranch,
  Terminal,
} from 'lucide-vue-next'
import IdeSettingsButton from '../ui/IdeSettingsButton.vue'
import ThemeToggle from '../ui/ThemeToggle.vue'
import ProjectManagerDialog from '../workspace/ProjectManagerDialog.vue'
import { useIdePrefsStore } from '../../stores/idePrefs'
import { useWorkspaceStore } from '../../stores/workspace'
import type { Project } from '../../api/types'
import type { BannerItemKey } from '../../api/settings'

/**
 * 统一顶栏外壳：WorkspaceLayout（全局页面）与 WorkBenchView（项目内）共用同一条顶栏。
 *
 * 左侧固定为当前项目名 + 导航；导航项与项目模块 tab 按下面的固定顺序混排：
 *   导航 ·（代码 文档 测试）· Agent ·（终端）· 数据库 · Gitea
 * 项目模块 tab 直接在这里渲染（链接到「当前项目」的工作台），任何页面看到的顶栏都一模一样；
 * 全局页面上点它们 = 进上次打开的项目看该模块。
 * 进入项目后还可通过插槽追加项目专属按钮：
 *   #actions  布局开关、自举徽标、重启后端…
 * 右侧的设置齿轮与主题切换由顶栏自己渲染，保证两处入口位置一致。
 *
 * 「项目管理」也收在顶栏：点当前项目名开弹窗（项目页已退役，弹窗才是入口）。
 */
const route = useRoute()
const router = useRouter()
const workspace = useWorkspaceStore()
const logoUrl = `${import.meta.env.BASE_URL}favicon.svg`

const navLeading = [{ key: 'nav' as BannerItemKey, label: '导航', name: 'nav', to: '/nav', icon: Compass }]
const navMiddle = [{ key: 'agents' as BannerItemKey, label: 'Agent', name: 'agents', to: '/agents', icon: Bot }]
const navTrailing = [
  { key: 'database' as BannerItemKey, label: '数据库', name: 'database', to: '/database', icon: Database },
  { key: 'gitea' as BannerItemKey, label: 'Gitea', name: 'gitea', to: '/gitea', icon: GitBranch },
]

/** 项目模块 tab；终端的顺序在 Agent 后面，所以拆成前/后两组 */
interface ModuleTab {
  key: BannerItemKey
  label: string
  icon: Component
}

const moduleLeading: ModuleTab[] = [
  { key: 'code', label: '代码', icon: Code2 },
  { key: 'docs', label: '文档', icon: FileText },
  { key: 'tests', label: '测试', icon: FlaskConical },
]
const moduleTail: ModuleTab[] = [{ key: 'terminal', label: '终端', icon: Terminal }]
const allModules = [...moduleLeading, ...moduleTail]

/** 导航条设置：用户在设置面板里勾选「导航条显示哪些项」，没勾的（隐藏项）就不渲染 */
const idePrefs = useIdePrefsStore()
function bannerVisible(key: BannerItemKey): boolean {
  return !idePrefs.prefs.bannerHidden.includes(key)
}
const visibleNavLeading = computed(() => navLeading.filter((item) => bannerVisible(item.key)))
const visibleNavMiddle = computed(() => navMiddle.filter((item) => bannerVisible(item.key)))
const visibleNavTrailing = computed(() => navTrailing.filter((item) => bannerVisible(item.key)))
const visibleModuleLeading = computed(() =>
  moduleLeading.filter((item) => bannerVisible(item.key)),
)
const visibleModuleTail = computed(() => moduleTail.filter((item) => bannerVisible(item.key)))

/** 当前高亮的项目模块（仅项目内有效；全局页面不高亮） */
const activeSectionKey = computed(() => {
  if (route.name !== 'workbench') return ''
  const value = typeof route.query.section === 'string' ? route.query.section : ''
  return allModules.some((item) => item.key === value) ? value : 'code'
})

/** 项目模块 tab 的目标：当前（或上次打开）的项目工作台 + 该模块 */
function sectionLink(key: string) {
  return {
    name: 'workbench',
    params: { projectId: currentProjectId.value },
    query: key === 'code' ? {} : { section: key },
  }
}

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

/** 右键导航项：在浏览器新标签页里打开同一目标 */
function openInNewTab(to: Parameters<typeof router.resolve>[0]) {
  const resolved = router.resolve(to)
  window.open(resolved.href, '_blank', 'noopener')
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
  <header class="app-header">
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
          v-for="item in visibleNavLeading"
          :key="item.name"
          :to="item.to"
          class="app-header__nav-item"
          :class="{ 'is-active': route.name === item.name }"
          @contextmenu.prevent="openInNewTab(item.to)"
        >
          <component :is="item.icon" :size="14" />
          {{ item.label }}
        </RouterLink>

        <!-- 项目模块 tab 的前半（代码 / 文档 / 测试） -->
        <RouterLink
          v-for="item in visibleModuleLeading"
          :key="item.key"
          :to="sectionLink(item.key)"
          class="app-header__nav-item"
          :class="{ 'is-active': activeSectionKey === item.key }"
          @contextmenu.prevent="openInNewTab(sectionLink(item.key))"
        >
          <component :is="item.icon" :size="14" />
          {{ item.label }}
        </RouterLink>

        <RouterLink
          v-for="item in visibleNavMiddle"
          :key="item.name"
          :to="item.to"
          class="app-header__nav-item"
          :class="{ 'is-active': route.name === item.name }"
          @contextmenu.prevent="openInNewTab(item.to)"
        >
          <component :is="item.icon" :size="14" />
          {{ item.label }}
        </RouterLink>

        <!-- 项目模块 tab 的后半（终端） -->
        <RouterLink
          v-for="item in visibleModuleTail"
          :key="item.key"
          :to="sectionLink(item.key)"
          class="app-header__nav-item"
          :class="{ 'is-active': activeSectionKey === item.key }"
          @contextmenu.prevent="openInNewTab(sectionLink(item.key))"
        >
          <component :is="item.icon" :size="14" />
          {{ item.label }}
        </RouterLink>

        <RouterLink
          v-for="item in visibleNavTrailing"
          :key="item.name"
          :to="item.to"
          class="app-header__nav-item"
          :class="{ 'is-active': route.name === item.name }"
          @contextmenu.prevent="openInNewTab(item.to)"
        >
          <component :is="item.icon" :size="14" />
          {{ item.label }}
        </RouterLink>
      </nav>
    </div>

    <div class="app-header__right">
      <slot name="actions" />
      <IdeSettingsButton />
      <ThemeToggle />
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
 * 顶栏全局统一：导航页也不再做半透明磨砂（壁上透出会让顶栏看起来是另一条）。
 */
.app-header__left {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

/* 左侧 flex 的 4px 间距已在导航内统一为 2px（与导航项间距一致），插槽内容无需再偏移 */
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
