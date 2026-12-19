<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as monaco from '../../utils/monaco'
import { getMonacoTheme } from '../../utils/monaco'
import { isDark } from '../../utils/theme'

const props = defineProps<{
  path: string
  original: string
  modified: string
  language: string
}>()

const container = ref<HTMLDivElement | null>(null)
let editor: monaco.editor.IStandaloneDiffEditor | null = null
let originalModel: monaco.editor.ITextModel | null = null
let modifiedModel: monaco.editor.ITextModel | null = null

function createModels() {
  originalModel?.dispose()
  modifiedModel?.dispose()

  originalModel = monaco.editor.createModel(
    props.original,
    props.language,
    monaco.Uri.parse(`inmemory://diff/original/${props.path}`),
  )
  modifiedModel = monaco.editor.createModel(
    props.modified,
    props.language,
    monaco.Uri.parse(`inmemory://diff/modified/${props.path}`),
  )

  editor?.setModel({ original: originalModel, modified: modifiedModel })
}

onMounted(() => {
  if (!container.value) return

  editor = monaco.editor.createDiffEditor(container.value, {
    theme: getMonacoTheme(),
    automaticLayout: true,
    readOnly: true,
    originalEditable: false,
    renderSideBySide: true,
    ignoreTrimWhitespace: false,
    fontSize: 13,
    lineHeight: 21,
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    padding: { top: 12 },
    renderOverviewRuler: false,
  })

  createModels()
})

watch(
  () => [props.path, props.language],
  () => createModels(),
)

watch(
  () => props.original,
  (value) => {
    if (originalModel && originalModel.getValue() !== value) originalModel.setValue(value)
  },
)

watch(
  () => props.modified,
  (value) => {
    if (modifiedModel && modifiedModel.getValue() !== value) modifiedModel.setValue(value)
  },
)

watch(isDark, () => monaco.editor.setTheme(getMonacoTheme()))

onBeforeUnmount(() => {
  editor?.dispose()
  editor = null
  originalModel?.dispose()
  modifiedModel?.dispose()
  originalModel = null
  modifiedModel = null
})
</script>

<template>
  <div ref="container" class="diff-editor" />
</template>

<style scoped>
.diff-editor {
  flex: 1;
  min-height: 0;
}
</style>
