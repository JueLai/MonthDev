<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import AppHeader from '../components/layout/AppHeader.vue'

const route = useRoute()

const fullBleed = computed(() => route.meta.fullBleed === true)
/** 导航页：顶栏做成半透明磨砂，让壁纸从背后透出来 */
const translucentBanner = computed(() => route.name === 'nav')

onMounted(() => {
  document.body.classList.add('fullscreen-route')
})

onBeforeUnmount(() => {
  document.body.classList.remove('fullscreen-route')
})
</script>

<template>
  <div class="workspace">
    <AppHeader :translucent="translucentBanner" />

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
</style>
