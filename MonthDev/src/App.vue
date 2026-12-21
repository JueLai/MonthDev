<script setup lang="ts">
import UiMermaidPreview from './components/ui/UiMermaidPreview.vue'
import UiToastHost from './components/ui/UiToastHost.vue'
</script>

<template>
  <RouterView />
  <UiToastHost />
  <UiMermaidPreview />
</template>
