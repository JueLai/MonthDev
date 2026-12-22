<script setup lang="ts">
import DatabaseWorkspace from '../components/database/DatabaseWorkspace.vue'
</script>

<template>
  <div class="database-page">
    <!-- 工作区的独立连接池：不归属任何项目，想连哪个库就连哪个库 -->
    <DatabaseWorkspace />
  </div>
</template>

<style scoped>
.database-page {
  display: flex;
  height: 100%;
  min-height: 0;
}
</style>
