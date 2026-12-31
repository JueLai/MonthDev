<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import {
  Bot,
  Compass,
  Database,
  FileText,
  Folder,
  GitBranch,
  Terminal,
} from 'lucide-vue-next'
import IdeSettingsButton from '../components/ui/IdeSettingsButton.vue'
import ThemeToggle from '../components/ui/ThemeToggle.vue'

const route = useRoute()
const logoUrl = `${import.meta.env.BASE_URL}favicon.svg`

const fullBleed = computed(() => route.meta.fullBleed === true)
/** 导航页：顶部导航条做成半透明磨砂，让壁纸从背后透出来 */
const translucentBanner = computed(() => route.name === 'nav')

const navItems = [
  { label: '导航', name: 'nav', to: '/nav', icon: Compass },
  { label: '项目', name: 'workspace', to: '/', icon: Folder },
  { label: 'Agent', name: 'agents', to: '/agents', icon: Bot },
  { label: '文档', name: 'docs', to: '/docs', icon: FileText },
  { label: '数据库', name: 'database', to: '/database', icon: Database },
  { label: '终端', name: 'terminal', to: '/terminal', icon: Terminal },
  { label: 'Gitea', name: 'gitea', to: '/gitea', icon: GitBranch },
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
    <header class="workspace__banner" :class="{ 'is-translucent': translucentBanner }">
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
      <div class="workspace__right">
        <IdeSettingsButton :solid="translucentBanner" />
        <ThemeToggle :class="{ 'is-solid': translucentBanner }" />
      </div>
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

/*
 * 导航页专用：导航条半透明磨砂，并且从左到右渐隐（右侧完全透明）。
 *
 * 磨砂层放在 ::before 上：这样 mask-image 只让「底色 + 模糊 + 分隔线」一起渐隐，
 * 而导航项、右侧的主题切换按钮在渐隐区里仍然完全可见（它们不在伪元素里）。
 */
.workspace__banner.is-translucent {
  background: transparent;
  border-bottom-color: transparent;
  box-shadow: none;
}

/*
 * 导航页的导航条右侧是透明的，图标直接浮在壁纸上会看不清。
 * 给它一个不透明的圆角底（子组件根元素会带上父组件的 scoped 属性，所以能直接选中）。
 */
.workspace__banner .theme-toggle.is-solid {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-muted);
}

.workspace__banner .theme-toggle.is-solid:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
  color: var(--text);
}

.workspace__right {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
}

.workspace__banner.is-translucent::before {
  content: '';
  position: absolute;
  inset: 0;
  /* banner 自己带 z-index 会创建层叠上下文，-1 仍在其内部、位于内容之下 */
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
