<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as monaco from '../../utils/monaco'
import { getMonacoTheme } from '../../utils/monaco'
import { isDark } from '../../utils/theme'
import { isHtmlFile } from '../../utils/language'
import { revealLabel } from '../../utils/platform'

const props = defineProps<{
  path: string
  language: string
  modelValue: string
  scope?: string
  readOnly?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'save'): void
  (e: 'open-in-browser', path: string): void
  (e: 'reveal-in-explorer', path: string): void
}>()

const container = ref<HTMLDivElement | null>(null)
const models = new Map<string, monaco.editor.ITextModel>()
let editor: monaco.editor.IStandaloneCodeEditor | null = null
let htmlPreviewKey: monaco.editor.IContextKey<boolean> | null = null

function resolveModel(path: string, value: string, language: string) {
  const cached = models.get(path)
  if (cached) return cached

  const uri = monaco.Uri.parse(`inmemory://model/${props.scope ? `${props.scope}/` : ''}${path}`)
  const model = monaco.editor.createModel(value, language, uri)
  models.set(path, model)
  return model
}

onMounted(() => {
  if (!container.value) return

  editor = monaco.editor.create(container.value, {
    model: resolveModel(props.path, props.modelValue, props.language),
    theme: getMonacoTheme(),
    readOnly: props.readOnly ?? false,
    automaticLayout: true,
    fontSize: 13,
    lineHeight: 21,
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    tabSize: 2,
    guides: {
      indentation: true,
      highlightActiveIndentation: true,
      bracketPairs: true,
    },
    minimap: {
      enabled: true,
      size: 'proportional',
      showSlider: 'mouseover',
    },
    scrollBeyondLastLine: false,
    padding: { top: 12 },
  })

  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => emit('save'))

  htmlPreviewKey = editor.createContextKey('monthdevHtmlFile', isHtmlFile(props.path))
  editor.addAction({
    id: 'monthdev.openInBrowser',
    label: '在浏览器中打开',
    precondition: 'monthdevHtmlFile',
    contextMenuGroupId: 'navigation',
    contextMenuOrder: 1,
    run: () => emit('open-in-browser', props.path),
  })

  editor.addAction({
    id: 'monthdev.revealInExplorer',
    label: revealLabel(),
    contextMenuGroupId: 'navigation',
    contextMenuOrder: 2,
    run: () => emit('reveal-in-explorer', props.path),
  })

  editor.onDidChangeModelContent(() => {
    const value = editor?.getValue() ?? ''
    if (value !== props.modelValue) emit('update:modelValue', value)
  })
})

watch(
  () => props.path,
  (path) => {
    if (!editor) return
    htmlPreviewKey?.set(isHtmlFile(path))
    editor.setModel(resolveModel(path, props.modelValue, props.language))
  },
)

watch(
  () => props.modelValue,
  (value) => {
    const model = editor?.getModel()
    if (model && model.getValue() !== value) model.setValue(value)
  },
)

watch(
  () => props.language,
  (language) => {
    const model = editor?.getModel()
    if (model) monaco.editor.setModelLanguage(model, language)
  },
)

watch(isDark, () => monaco.editor.setTheme(getMonacoTheme()))

watch(
  () => props.readOnly,
  (readOnly) => editor?.updateOptions({ readOnly: readOnly ?? false }),
)

function insertSnippet(text: string) {
  if (!editor) return

  const selection = editor.getSelection()
  if (!selection) return

  editor.executeEdits('insert-snippet', [
    { range: selection, text, forceMoveMarkers: true },
  ])
  editor.focus()
}

defineExpose({ insertSnippet })

onBeforeUnmount(() => {
  editor?.dispose()
  editor = null
  htmlPreviewKey = null
  models.forEach((model) => model.dispose())
  models.clear()
})
</script>

<template>
  <div ref="container" class="monaco-editor" />
</template>

<style scoped>
.monaco-editor {
  flex: 1;
  min-height: 0;
}
</style>
