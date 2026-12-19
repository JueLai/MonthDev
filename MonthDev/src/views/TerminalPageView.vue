<script setup lang="ts">
import TerminalWorkspace from '../components/terminal/TerminalWorkspace.vue'
</script>

<template>
  <div class="terminal-page">
    <!-- project-id 为空串：独立终端，默认在用户主目录，仍支持多标签与 SSH -->
    <TerminalWorkspace project-id="" />
  </div>
</template>

<style scoped>
.terminal-page {
  display: flex;
  height: 100%;
  min-height: 0;
}
</style>
