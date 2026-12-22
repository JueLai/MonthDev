<script setup lang="ts">
import UiBackendRestartOverlay from './components/ui/UiBackendRestartOverlay.vue'
import UiMermaidPreview from './components/ui/UiMermaidPreview.vue'
import UiToastHost from './components/ui/UiToastHost.vue'
</script>

<template>
  <RouterView />
  <UiToastHost />
  <UiMermaidPreview />
  <UiBackendRestartOverlay />
</template>
