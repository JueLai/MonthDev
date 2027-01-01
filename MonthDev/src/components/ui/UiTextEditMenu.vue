<script setup lang="ts">
import { computed, ref } from 'vue'
import UiContextMenu from './UiContextMenu.vue'
import {
  applyTextEditColor,
  applyTextEditFormat,
  applyTextEditTable,
  closeTextEditMenu,
  runTextEditAction,
  runTextEditMenuExtra,
  textEditMenu,
  textEditMenuItems,
  type TextEditAction,
} from '../../utils/globalContextMenu'
import type { TextColorProp } from '../../utils/markdownColor'
import type { TableAction, TextFormatAction } from '../../utils/markdownFormat'

/**
 * 右键落在输入框 / 文本域 / 可编辑区域时的全局编辑菜单（撤销 / 重做 / 剪切 / 复制 / 粘贴 / 全选）；
 * 可编辑的 Markdown 预览区（文档页所见即所得）额外提供样式与文字 / 背景颜色两个二级菜单
 */
const menu = computed(() => textEditMenu.value)
const items = computed(() => (menu.value ? textEditMenuItems(menu.value) : []))

/** 自定义颜色：借用浏览器自带的取色器，菜单关掉后它还得在，所以放在菜单外面 */
const picker = ref<HTMLInputElement | null>(null)
const pickerStyle = ref<Record<string, string>>({})
let pickerProp: TextColorProp = 'color'
let lastPicked = ''

/**
 * 菜单项的 key：
 * - `fmt:<动作>`：常用格式（粗体 / 标题 / 代码块 / 表格…）
 * - `tbl:<动作>`：表格增删行列
 * - `color:<颜色>` / `bg:<颜色>`：文字色 / 底色，`custom` 表示自定义颜色
 * - 其余先交给页面追加的条目（文档页：复制全文 / 预览 / 编辑模式 / 固定页宽），
 *   都不是才是普通编辑动作（撤销 / 剪切 / 复制…）
 */
function handleSelect(key: string) {
  const format = /^fmt:(.+)$/.exec(key)
  if (format) {
    applyTextEditFormat(format[1] as TextFormatAction)
    return
  }

  const table = /^tbl:(.+)$/.exec(key)
  if (table) {
    applyTextEditTable(table[1] as TableAction)
    return
  }

  const match = /^(color|bg):(.+)$/.exec(key)
  if (!match) {
    if (runTextEditMenuExtra(key)) return
    runTextEditAction(key as TextEditAction)
    return
  }
  const prop: TextColorProp = match[1] === 'bg' ? 'background' : 'color'
  const value = match[2] ?? ''

  if (value !== 'custom') {
    applyTextEditColor(prop, value)
    return
  }

  // 取色器就开在菜单弹出的位置，弹完再让用户挑
  const at = menu.value
  if (at) pickerStyle.value = { left: `${at.x}px`, top: `${at.y}px` }
  pickerProp = prop
  lastPicked = ''
  const input = picker.value
  if (!input) return
  input.value = prop === 'color' ? '#e11d48' : '#fef08a'
  input.click()
}

function handlePicked(event: Event) {
  const value = (event.target as HTMLInputElement).value
  if (value === lastPicked) return
  lastPicked = value
  applyTextEditColor(pickerProp, value)
}
</script>

<template>
  <UiContextMenu
    :visible="Boolean(menu)"
    :x="menu?.x ?? 0"
    :y="menu?.y ?? 0"
    :items="items"
    @select="handleSelect"
    @close="closeTextEditMenu()"
  />
  <input
    ref="picker"
    class="ui-text-edit-menu__picker"
    type="color"
    tabindex="-1"
    aria-hidden="true"
    :style="pickerStyle"
    @input="handlePicked"
    @change="handlePicked"
  />
</template>

<style scoped>
/* 只是给原生取色器一个弹出位置：本身不显示、也不挡鼠标 */
.ui-text-edit-menu__picker {
  position: fixed;
  width: 1px;
  height: 1px;
  padding: 0;
  border: none;
  opacity: 0;
  pointer-events: none;
}
</style>
