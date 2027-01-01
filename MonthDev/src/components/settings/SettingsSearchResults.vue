<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight } from 'lucide-vue-next'
import { useSettingsPanelStore } from '../../stores/settingsPanel'
import SettingsHighlight from './SettingsHighlight.vue'
import { countHits, searchSettings } from './search'
import type { SettingsPageId } from './registry'

/**
 * 搜索结果列表：按页面分组列出命中的设置项（标题 / 说明带高亮）。
 * 只有页面级命中的页（搜「白名单」命中「命令策略」页）也列一行页面说明。
 * 点分组标题跳到该页并清空搜索词；当前上下文进不去的页（例如没有项目时的项目页）不列出。
 */

const props = defineProps<{ query: string }>()

const panel = useSettingsPanelStore()

const groups = computed(() =>
  searchSettings(props.query).filter((group) => panel.pageEnabled(group.pageId)),
)

const total = computed(() => countHits(groups.value))

function openPage(pageId: SettingsPageId): void {
  panel.query = ''
  panel.goto(pageId)
}
</script>

<template>
  <div class="search-res">
    <p class="search-res__summary">
      找到 <b>{{ total }}</b> 个与「{{ query.trim() }}」匹配的设置
    </p>

    <p v-if="!total" class="search-res__empty">没有找到匹配的设置，试试其它关键词。</p>

    <section v-for="group in groups" :key="group.pageId" class="search-res__group">
      <button type="button" class="search-res__link" @click="openPage(group.pageId)">
        <SettingsHighlight :text="group.pageTitle" :query="query" />
        <ChevronRight :size="14" />
      </button>

      <!-- 只有页面级命中：给一句页面说明，让用户知道点进去是哪个分类 -->
      <p v-if="group.pageHit && !group.items.length" class="search-res__pagedesc">
        <SettingsHighlight :text="group.pageDesc" :query="query" />
      </p>

      <div v-for="item in group.items" :key="item.fieldId" class="search-res__item">
        <span class="search-res__title">
          <SettingsHighlight :text="item.title" :query="query" />
        </span>
        <p class="search-res__desc">
          <SettingsHighlight :text="item.desc" :query="query" />
        </p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.search-res__summary {
  margin: 0 0 20px;
  color: var(--text-muted);
  font-size: 13px;
}

.search-res__summary b {
  color: var(--text);
}

.search-res__empty {
  margin: 0;
  padding: 12px 0;
  color: var(--text-subtle);
  font-size: 13px;
}

.search-res__group + .search-res__group {
  margin-top: 24px;
}

.search-res__link {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 0 0 8px;
  border: none;
  border-bottom: 1px solid var(--border);
  background: none;
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}

.search-res__link:hover {
  color: var(--accent-text);
}

.search-res__pagedesc {
  max-width: 660px;
  margin: 10px 0 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.55;
}

.search-res__item {
  padding: 10px 0 10px 12px;
}

.search-res__item + .search-res__item {
  border-top: 1px solid var(--border);
}

.search-res__title {
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
}

.search-res__desc {
  max-width: 660px;
  margin: 3px 0 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.55;
}
</style>
