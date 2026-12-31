<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as monaco from '../../utils/monaco'
import { getMonacoTheme } from '../../utils/monaco'
import { isDark } from '../../utils/theme'
import UiContextMenu from '../ui/UiContextMenu.vue'
import type { UiMenuEntry } from '../ui/contextMenu'
import { monacoMenuItems, placeCursorAtPointer, runMonacoMenuAction } from '../../utils/monacoMenu'

const props = defineProps<{
  path: string
  original: string
  modified: string
  language: string
}>()

const container = ref<HTMLDivElement | null>(null)
let editor: monaco.editor.IStandaloneDiffEditor | null = null
/** 右键菜单：Monaco 自带的关掉，与全站统一（两边共用一套） */
const menu = ref<{ x: number; y: number } | null>(null)
const menuItems = ref<UiMenuEntry[]>([])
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
    contextmenu: false,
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

/** 右键落在左栏还是右栏：拿 DOM 包含关系判断，比坐标比对可靠 */
function sideOf(event: MouseEvent) {
  if (!editor) return null
  const target = event.target instanceof Node ? event.target : null
  const sides = [editor.getOriginalEditor(), editor.getModifiedEditor()]
  return sides.find((side) => Boolean(target && side.getDomNode()?.contains(target))) ?? sides[1]
}

/** 当前菜单对应的那一栏（菜单打开时记下，动作就发给它） */
let menuSide: monaco.editor.ICodeEditor | null = null

function openEditorMenu(event: MouseEvent) {
  const side = sideOf(event)
  if (!side) return
  menuSide = side
  placeCursorAtPointer(side, event)
  // diff 两边都只读
  menuItems.value = monacoMenuItems(side, true)
  menu.value = { x: event.clientX, y: event.clientY }
}

function handleMenuSelect(key: string) {
  if (menuSide) runMonacoMenuAction(menuSide, key)
}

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
  <div ref="container" class="diff-editor" @contextmenu.prevent.stop="openEditorMenu" />
  <UiContextMenu
    :visible="Boolean(menu)"
    :x="menu?.x ?? 0"
    :y="menu?.y ?? 0"
    :items="menuItems"
    @select="handleMenuSelect"
    @close="menu = null"
  />
</template>

<style scoped>
.diff-editor {
  flex: 1;
  min-height: 0;
}
</style>
