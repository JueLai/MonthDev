<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import {
  Blocks,
  Bot,
  FileText,
  Folder,
  GitBranch,
  LayoutDashboard,
  Settings,
  Terminal,
} from 'lucide-vue-next'
import ThemeToggle from '../components/ui/ThemeToggle.vue'

const route = useRoute()
const logoUrl = `${import.meta.env.BASE_URL}favicon.svg`

const fullBleed = computed(() => route.meta.fullBleed === true)

const navItems = [
  { label: '工作看板', name: 'board', to: '/board', icon: LayoutDashboard },
  { label: '项目', name: 'workspace', to: '/', icon: Folder },
  { label: 'Agent', name: 'agents', to: '/agents', icon: Bot },
  { label: '文档', name: 'docs', to: '/docs', icon: FileText },
  { label: '组件', name: 'components', to: '/components', icon: Blocks },
  { label: '终端', name: 'terminal', to: '/terminal', icon: Terminal },
  { label: 'Gitea', name: 'gitea', to: '/gitea', icon: GitBranch },
  { label: '设置', name: 'settings', to: '/settings', icon: Settings },
]

onMounted(() => {
  document.body.classList.add('fullscreen-route')
})

onBeforeUnmount(() => {
  document.body.classList.remove('fullscreen-route')
})
</script>

<template>
  <div class="workspace">
    <header class="workspace__banner">
      <div class="workspace__left">
        <img class="workspace__logo" :src="logoUrl" alt="" width="20" height="20" />
        <span class="workspace__brand">WorkSpace</span>
        <span class="workspace__divider" aria-hidden="true" />
        <nav class="workspace__nav">
          <RouterLink
            v-for="item in navItems"
            :key="item.name"
            :to="item.to"
            class="workspace__nav-item"
            :class="{ 'is-active': route.name === item.name }"
          >
            <component :is="item.icon" :size="14" />
            {{ item.label }}
          </RouterLink>
        </nav>
      </div>
      <ThemeToggle />
    </header>

    <div class="workspace__content" :class="{ 'is-full': fullBleed }">
      <RouterView />
    </div>
  </div>
</template>

<style scoped>
.workspace {
  display: flex;
  flex-direction: column;
  height: 100svh;
  box-sizing: border-box;
  background: var(--bg);
  color: var(--text);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
  text-align: left;
  letter-spacing: normal;
}

.workspace__banner {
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

.workspace__left {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.workspace__logo {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  border: 1px solid var(--banner-logo-border);
  border-radius: 5px;
  background: var(--banner-logo-bg);
  box-shadow: var(--banner-logo-shadow);
}

.workspace__brand {
  flex-shrink: 0;
  color: var(--banner-text);
  font-size: 13px;
  font-weight: 600;
}

.workspace__divider {
  flex-shrink: 0;
  width: 1px;
  height: 16px;
  background: var(--banner-divider);
}

.workspace__nav {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.workspace__nav::-webkit-scrollbar {
  display: none;
}

.workspace__nav-item {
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

.workspace__nav-item:hover {
  background: var(--banner-surface);
  color: var(--banner-text);
}

.workspace__nav-item.is-active {
  background: var(--banner-surface-strong);
  color: var(--banner-surface-strong-text);
  box-shadow: var(--banner-surface-strong-shadow);
}

.workspace__nav-item:focus-visible {
  outline: 1px solid var(--banner-focus);
  outline-offset: -1px;
}

.workspace__content {
  flex: 1;
  min-height: 0;
  padding: 20px;
  overflow-y: auto;
}

.workspace__content.is-full {
  padding: 0;
  overflow: hidden;
}

@media (max-width: 720px) {
  .workspace__brand,
  .workspace__divider {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .workspace__nav-item {
    transition: none;
  }
}
</style>
