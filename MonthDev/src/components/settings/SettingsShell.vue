<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronRight, Search, X } from 'lucide-vue-next'
import { useSettingsPanelStore } from '../../stores/settingsPanel'
import { useWorkspaceStore } from '../../stores/workspace'
import SettingsPage from './SettingsPage.vue'
import SettingsSearchResults from './SettingsSearchResults.vue'
import { SETTINGS_PAGES, parentOf, type SettingsScope } from './registry'

/**
 * 通用设置面板的壳：遮罩 + 面板 + 顶栏（搜索 / 作用域 / 关闭）+ 左树 + 右滚动区。
 *
 * 全应用只挂一份（App.vue），开合与当前页面由 stores/settingsPanel 管；
 * 页面内容按 registry 的登记渲染：schema 字段走 SettingsPage，自定义区块走各自的 Section 组件。
 * 版式参照根目录的 settings-panel-demo.html，颜色一律走项目的 CSS 变量（深浅主题自动跟随）。
 */

const panel = useSettingsPanelStore()
const workspace = useWorkspaceStore()

const panelEl = ref<HTMLElement | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)
const paneScroll = ref<HTMLElement | null>(null)
/** 折叠的分组（记分组名） */
const collapsed = ref<Set<string>>(new Set())
/** 每个「作用域:页面」的滚动位置，切页回来时恢复 */
const scrollCache = new Map<string, number>()
let previousActive: HTMLElement | null = null
let maskPressed = false

function keyOf(): string {
  return `${panel.scope}:${panel.page}`
}

function isCollapsed(label: string): boolean {
  return collapsed.value.has(label)
}

function toggleGroup(label: string): void {
  const next = new Set(collapsed.value)
  if (next.has(label)) next.delete(label)
  else next.add(label)
  collapsed.value = next
}

/** 当前页所在分组始终展开（搜索命中的分组也全部展开） */
function expandActiveGroup(): void {
  const label = parentOf(panel.page)
  if (!label || !collapsed.value.has(label)) return
  const next = new Set(collapsed.value)
  next.delete(label)
  collapsed.value = next
}

watch(
  () => panel.query,
  (query) => {
    // 搜索时不保留折叠态，避免命中结果被折在组里看不到
    if (query.trim()) collapsed.value = new Set()
    else expandActiveGroup()
    // 进出搜索态时内容整块换了，滚回顶部
    const el = paneScroll.value
    if (el) el.scrollTop = 0
  },
)

/** 当前页面在当前作用域下要渲染的组件、props 与 schema 字段分组 */
const target = computed(() => {
  const def = panel.pageDef
  const entry = def.scopes[panel.scope]
  if (!entry) return null
  return {
    fields: entry.fields ?? [],
    component: entry.component,
    props: entry.props?.({ projectId: panel.projectId, scope: panel.scope }) ?? {},
  }
})

/** 搜索中：右区换成搜索结果列表（左树仍然按页面标题/keywords 过滤） */
const searching = computed(() => panel.query.trim().length > 0)

function restoreScroll(): void {
  const el = paneScroll.value
  if (!el) return
  el.scrollTop = scrollCache.get(keyOf()) ?? 0
}

function onPaneScroll(): void {
  const el = paneScroll.value
  if (el) scrollCache.set(keyOf(), el.scrollTop)
}

watch(
  () => keyOf(),
  () => {
    expandActiveGroup()
    void nextTick(restoreScroll)
  },
)

watch(
  () => panel.visible,
  (visible) => {
    if (visible) {
      previousActive = document.activeElement as HTMLElement | null
      expandActiveGroup()
      void nextTick(() => {
        restoreScroll()
        searchInput.value?.focus()
      })
      return
    }
    previousActive?.focus?.()
    previousActive = null
  },
)

function onMaskMousedown(event: MouseEvent): void {
  maskPressed = event.target === event.currentTarget
}

function onMaskMouseup(event: MouseEvent): void {
  const isFullClick = maskPressed && event.target === event.currentTarget
  maskPressed = false
  if (isFullClick) panel.close()
}

function setScope(scope: SettingsScope): void {
  panel.setScope(scope)
}

/** 从左树点页：顺手清掉搜索词（否则右区还停在结果列表上） */
function openFromTree(pageId: Parameters<typeof panel.goto>[0]): void {
  panel.query = ''
  panel.goto(pageId)
}

/** 面板里可能开着下一层弹窗（例如连接表单），那时 Esc 归弹窗处理 */
function hasInnerDialog(): boolean {
  return document.querySelectorAll('.ui-dialog-mask').length > 0
}

function focusableElements(): HTMLElement[] {
  if (!panelEl.value) return []
  const selector =
    'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'
  return Array.from(panelEl.value.querySelectorAll<HTMLElement>(selector))
}

function handleKeydown(event: KeyboardEvent): void {
  if (!panel.visible) return

  if (event.key === 'Escape') {
    if (!hasInnerDialog()) {
      event.preventDefault()
      panel.close()
    }
    return
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    searchInput.value?.focus()
    searchInput.value?.select()
    return
  }

  if (event.key !== 'Tab') return

  const elements = focusableElements()
  if (!elements.length) return
  const first = elements[0]
  const last = elements[elements.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  // 直达链接：#/settings/<pageId> 打开面板就直接落在那一页
  const deepLink = panel.hashPage()
  if (deepLink) panel.open(deepLink, { projectId: workspace.lastProjectId })
})
onBeforeUnmount(() => window.removeEventListener('keydown', handleKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="panel.visible"
      class="settings-shell"
      @mousedown="onMaskMousedown"
      @mouseup="onMaskMouseup"
    >
      <div
        ref="panelEl"
        class="settings-shell__panel"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
      >
        <header class="settings-shell__topbar">
          <div class="settings-shell__search">
            <Search class="settings-shell__search-icon" :size="14" />
            <input
              ref="searchInput"
              v-model="panel.query"
              type="text"
              placeholder="搜索设置"
              autocomplete="off"
              spellcheck="false"
              aria-label="搜索设置"
            />
            <span class="settings-shell__kbd">Ctrl+F</span>
          </div>

          <div class="settings-shell__scopes" role="tablist" aria-label="作用域">
            <button
              type="button"
              role="tab"
              class="settings-shell__scope"
              :class="{ 'is-active': panel.scope === 'global' }"
              :aria-selected="panel.scope === 'global'"
              :disabled="!panel.scopeOptionEnabled('global')"
              :title="
                panel.scopeOptionEnabled('global')
                  ? '对所有项目生效'
                  : '当前页面只在工作区作用域可用'
              "
              @click="setScope('global')"
            >
              用户
            </button>
            <button
              type="button"
              role="tab"
              class="settings-shell__scope"
              :class="{ 'is-active': panel.scope === 'project' }"
              :aria-selected="panel.scope === 'project'"
              :disabled="!panel.scopeOptionEnabled('project')"
              :title="
                panel.scopeOptionEnabled('project')
                  ? '只对当前项目生效'
                  : panel.canUseProjectScope
                    ? '当前页面只在用户作用域可用'
                    : '当前入口没有指定项目，无法切到工作区作用域'
              "
              @click="setScope('project')"
            >
              工作区
            </button>
          </div>

          <div class="settings-shell__spacer" />

          <button
            type="button"
            class="settings-shell__close"
            title="关闭设置"
            aria-label="关闭设置"
            @click="panel.close()"
          >
            <X :size="14" />
          </button>
        </header>

        <div class="settings-shell__body">
          <aside class="settings-shell__sidebar">
            <ul class="settings-shell__nav">
              <li v-for="group in panel.tree" :key="group.label">
                <button
                  type="button"
                  class="settings-shell__cat settings-shell__cat--group"
                  :aria-expanded="!isCollapsed(group.label)"
                  @click="toggleGroup(group.label)"
                >
                  <ChevronRight
                    class="settings-shell__chevron"
                    :class="{ 'is-expanded': !isCollapsed(group.label) }"
                    :size="14"
                  />
                  <span class="settings-shell__cat-label">{{ group.label }}</span>
                </button>
                <ul v-show="!isCollapsed(group.label)" class="settings-shell__subnav">
                  <li v-for="id in group.pages" :key="id">
                    <button
                      type="button"
                      class="settings-shell__cat"
                      :class="{
                        'is-active': panel.page === id,
                        'is-disabled': !panel.pageEnabled(id),
                      }"
                      :aria-current="panel.page === id ? 'page' : undefined"
                      :disabled="!panel.pageEnabled(id)"
                      :title="
                        panel.pageEnabled(id)
                          ? undefined
                          : '这个页面只在工作区作用域可用，请从项目里打开'
                      "
                      @click="openFromTree(id)"
                    >
                      <span class="settings-shell__cat-label">{{ SETTINGS_PAGES[id].title }}</span>
                    </button>
                  </li>
                </ul>
              </li>
            </ul>

            <p v-if="!panel.tree.length" class="settings-shell__tree-empty">
              「{{ panel.query }}」没有匹配的设置页
            </p>
          </aside>

          <main class="settings-shell__pane">
            <div ref="paneScroll" class="settings-shell__scroll" @scroll.passive="onPaneScroll">
              <div v-if="searching" class="settings-shell__inner">
                <SettingsSearchResults :query="panel.query" />
              </div>

              <div v-else class="settings-shell__inner">
                <h1 class="settings-shell__title">{{ panel.pageDef.title }}</h1>
                <p class="settings-shell__desc">{{ panel.pageDef.desc }}</p>

                <div class="settings-shell__banner" :class="{ 'is-project': panel.scope === 'project' }">
                  <span v-if="panel.scope === 'project'">
                    工作区作用域：这些修改只对当前项目生效，保存在 <code>.monthdev/</code> 目录中。
                  </span>
                  <span v-else>全局作用域：这里的修改会对所有项目生效。</span>
                </div>

                <div class="settings-shell__content">
                  <SettingsPage
                    v-if="target"
                    :key="`${panel.scope}:${panel.page}:${panel.projectId}`"
                    :sections="target.fields"
                  >
                    <component
                      :is="target.component"
                      v-if="target.component"
                      v-bind="target.props"
                    />
                  </SettingsPage>
                  <p v-else class="settings-shell__unsupported">
                    <template v-if="panel.canUseProjectScope">
                      该页面在当前作用域下不可用，请切换上方的「用户 / 工作区」再查看。
                    </template>
                    <template v-else>
                      这个页面只在工作区作用域可用：当前入口没有指定项目，请从项目里打开。
                    </template>
                  </p>
                </div>
              </div>
            </div>
          </main>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* 遮罩与 UiDialog 保持同一套观感：主题化的 --mask + 轻微模糊，浅深主题自动跟随 */
.settings-shell {
  position: fixed;
  inset: 0;
  z-index: 150;
  display: grid;
  place-items: center;
  background: var(--mask);
  -webkit-backdrop-filter: blur(1px);
  backdrop-filter: blur(2px);
  animation: settings-shell-mask-in 120ms ease-out;
}

@keyframes settings-shell-mask-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes settings-shell-in {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.99);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.settings-shell__panel {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 70vw;
  height: 80vh;
  min-width: min(820px, calc(100vw - 32px));
  min-height: min(520px, calc(100vh - 32px));
  max-width: min(1400px, calc(100vw - 32px));
  max-height: min(1040px, calc(100vh - 32px));
  overflow: hidden;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  color: var(--text);
  animation: settings-shell-in 120ms ease-out;
}

/* ------------------------------------------------------------ 顶栏 */

.settings-shell__topbar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 16px;
  height: 48px;
  padding: 0 16px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-muted);
}

.settings-shell__search {
  position: relative;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  width: 360px;
  max-width: 40vw;
}

.settings-shell__search-icon {
  position: absolute;
  left: 9px;
  color: var(--text-subtle);
  pointer-events: none;
}

.settings-shell__search input {
  width: 100%;
  height: 28px;
  padding: 0 46px 0 30px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
}

.settings-shell__search input::placeholder {
  color: var(--text-subtle);
}

.settings-shell__search input:focus {
  border-color: var(--accent);
  outline: none;
}

.settings-shell__kbd {
  position: absolute;
  right: 8px;
  height: 16px;
  padding: 0 5px;
  border: 1px solid var(--border-strong);
  border-radius: 3px;
  color: var(--text-subtle);
  font-size: 10px;
  line-height: 16px;
  pointer-events: none;
}

.settings-shell__scopes {
  display: flex;
  align-items: center;
  gap: 4px;
}

.settings-shell__scope {
  padding: 5px 10px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--text-subtle);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: color 120ms ease;
}

.settings-shell__scope:hover:not(:disabled) {
  color: var(--text);
}

.settings-shell__scope.is-active {
  border-bottom-color: var(--text);
  color: var(--text);
  font-weight: 500;
}

.settings-shell__scope:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.settings-shell__spacer {
  flex: 1;
}

.settings-shell__close {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.settings-shell__close:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.settings-shell__close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

/* ------------------------------------------------------------ 主体 */

.settings-shell__body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.settings-shell__sidebar {
  flex-shrink: 0;
  width: 232px;
  box-sizing: border-box;
  padding: 8px;
  overflow-y: auto;
  border-right: 1px solid var(--border);
  background: var(--surface-muted);
}

.settings-shell__nav,
.settings-shell__subnav {
  margin: 0;
  padding: 0;
  list-style: none;
}

.settings-shell__subnav {
  padding-left: 12px;
}

.settings-shell__cat {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 5px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background-color 100ms ease;
}

.settings-shell__cat:hover {
  background: var(--surface-hover);
}

.settings-shell__cat.is-active {
  background: var(--accent-soft);
  color: var(--accent-text);
  font-weight: 500;
}

/* 当前上下文进不了的页（例如没指定项目时的项目页）置灰 */
.settings-shell__cat.is-disabled {
  color: var(--text-disabled);
  cursor: default;
}

.settings-shell__cat.is-disabled:hover {
  background: transparent;
}

.settings-shell__subnav .settings-shell__cat {
  padding-left: 18px;
}

.settings-shell__cat--group {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.settings-shell__chevron {
  flex-shrink: 0;
  color: var(--text-subtle);
  transition: transform 120ms ease;
}

.settings-shell__chevron.is-expanded {
  transform: rotate(90deg);
}

.settings-shell__cat-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.settings-shell__tree-empty {
  margin: 10px 8px;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.settings-shell__pane {
  flex: 1;
  min-width: 0;
  background: var(--surface);
}

.settings-shell__scroll {
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* 内容区铺满右栏：面板宽度随窗口走（最宽 1400px），固定 max-width 会在右侧留一大条空白 */
.settings-shell__inner {
  box-sizing: border-box;
  width: 100%;
  padding: 24px 36px 60px;
}

.settings-shell__title {
  margin: 0 0 6px;
  font-size: 22px;
  font-weight: 600;
}

.settings-shell__desc {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.6;
}

.settings-shell__banner {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
  padding: 8px 12px;
  border-left: 2px solid var(--border-strong);
  border-radius: 3px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}

.settings-shell__banner.is-project {
  border-left-color: var(--accent);
  background: var(--accent-soft);
  color: var(--text);
}

.settings-shell__banner code {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface);
  color: var(--accent-text);
  font-family: var(--font-mono);
  font-size: 11px;
}

.settings-shell__content {
  margin-top: 20px;
}

.settings-shell__unsupported {
  margin: 0;
  color: var(--text-subtle);
  font-size: 13px;
}

@media (prefers-reduced-motion: reduce) {
  .settings-shell,
  .settings-shell__panel {
    animation: none;
  }

  .settings-shell__scope,
  .settings-shell__cat,
  .settings-shell__chevron,
  .settings-shell__close {
    transition: none;
  }
}
</style>
