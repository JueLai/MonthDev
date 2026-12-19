<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    patch: string
    binary?: boolean
  }>(),
  {
    binary: false,
  },
)

interface PatchLine {
  text: string
  oldNo: number | null
  newNo: number | null
  kind: string
}

function parsePatch(patch: string): PatchLine[] {
  if (!patch) return []
  const raw = patch.replace(/\n$/, '').split('\n')
  let oldNo = 0
  let newNo = 0

  return raw.map((line) => {
    if (line.startsWith('@@')) {
      const match = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
      if (match) {
        oldNo = Number(match[1])
        newNo = Number(match[2])
      }
      return { text: line, oldNo: null, newNo: null, kind: 'is-hunk' }
    }

    if (
      line.startsWith('diff --git') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ')
    ) {
      return { text: line, oldNo: null, newNo: null, kind: 'is-meta' }
    }

    if (line.startsWith('+')) {
      const value = newNo
      newNo += 1
      return { text: line, oldNo: null, newNo: value, kind: 'is-add' }
    }

    if (line.startsWith('-')) {
      const value = oldNo
      oldNo += 1
      return { text: line, oldNo: value, newNo: null, kind: 'is-del' }
    }

    if (line.startsWith('\\')) {
      return { text: line, oldNo: null, newNo: null, kind: 'is-meta' }
    }

    const oldValue = oldNo || null
    const newValue = newNo || null
    oldNo = oldValue ? oldNo + 1 : oldNo
    newNo = newValue ? newNo + 1 : newNo
    return { text: line, oldNo: oldValue, newNo: newValue, kind: '' }
  })
}

const lines = computed(() => parsePatch(props.patch))
</script>

<template>
  <div v-if="binary" class="patch-empty">二进制文件无法预览</div>
  <pre v-else-if="lines.length" class="patch"><code><span
    v-for="(line, index) in lines"
    :key="index"
    class="patch__row"
    :class="line.kind"
  ><span class="patch__no">{{ line.oldNo ?? '' }}</span><span class="patch__no">{{ line.newNo ?? '' }}</span><span class="patch__line">{{ line.text || ' ' }}</span></span></code></pre>
  <div v-else class="patch-empty">暂无变更内容</div>
</template>

<style scoped>
.patch {
  margin: 0;
  padding: 6px 0;
  background: var(--surface);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
}

.patch code {
  display: block;
  min-width: max-content;
  padding: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font-size: inherit;
  line-height: inherit;
}

.patch__row {
  display: flex;
  align-items: stretch;
}

.patch__no {
  flex-shrink: 0;
  width: 34px;
  box-sizing: border-box;
  padding: 0 7px;
  color: var(--text-disabled);
  font-variant-numeric: tabular-nums;
  text-align: right;
  user-select: none;
}

.patch__row > .patch__no:nth-child(2) {
  border-right: 1px solid var(--border);
}

.patch__line {
  flex: 1;
  padding: 0 12px 0 10px;
  white-space: pre;
}

.patch__row.is-add {
  background: rgba(26, 127, 55, 0.08);
}

.patch__row.is-add .patch__line {
  color: var(--success);
}

.patch__row.is-del {
  background: rgba(207, 34, 46, 0.08);
}

.patch__row.is-del .patch__line {
  color: var(--danger);
}

.patch__row.is-hunk {
  background: var(--accent-soft);
}

.patch__row.is-hunk .patch__line {
  color: var(--info);
}

.patch__row.is-meta .patch__line {
  color: var(--text-subtle);
}

.patch-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 80px;
  color: var(--text-subtle);
  font-size: 12px;
}
</style>
