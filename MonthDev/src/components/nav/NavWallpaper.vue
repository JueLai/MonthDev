<script setup lang="ts">
import { computed } from 'vue'
import { useNavStore } from '../../stores/nav'
import { isDark } from '../../utils/theme'

/**
 * 导航页的壁纸层：铺满整页的背景图 + 可调遮罩与模糊。
 * 只挂在导航页里，其它页面不受影响。
 */

const nav = useNavStore()

const url = computed(() => nav.wallpaperSrc)
/** 遮罩颜色跟随主题：浅色主题用白纱、深色主题用黑纱，避免壁纸把内容吃掉 */
const scrim = computed(() => (isDark.value ? '15, 17, 21' : '246, 247, 249'))
const imageStyle = computed(() => ({
  backgroundImage: url.value ? `url("${url.value}")` : 'none',
  // 只在用户真的拖了模糊滑杆时才模糊；默认 0，保证 4K 原图按屏幕像素清晰铺开
  filter: nav.wallpaper.blur > 0 ? `blur(${nav.wallpaper.blur}px)` : 'none',
  // 模糊会让边缘透出底色，稍微放大一圈盖住
  transform: nav.wallpaper.blur > 0 ? `scale(${1 + nav.wallpaper.blur / 120})` : 'none',
}))
const scrimStyle = computed(() => ({
  background: `rgba(${scrim.value}, ${nav.wallpaper.dim})`,
}))
</script>

<template>
  <div v-if="url" class="wallpaper" aria-hidden="true">
    <div class="wallpaper__image" :style="imageStyle" />
    <div class="wallpaper__scrim" :style="scrimStyle" />
  </div>
</template>

<style scoped>
.wallpaper {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}

.wallpaper__image {
  position: absolute;
  inset: 0;
  background-position: center;
  background-size: cover;
  background-repeat: no-repeat;
  /* 壁纸保持原始分辨率铺满，不做平滑缩放在高分屏上反而更清晰 */
  image-rendering: auto;
  transition: filter 150ms ease;
}

.wallpaper__scrim {
  position: absolute;
  inset: 0;
  transition: background-color 150ms ease;
}

@media (prefers-reduced-motion: reduce) {
  .wallpaper__image,
  .wallpaper__scrim {
    transition: none;
  }
}
</style>
