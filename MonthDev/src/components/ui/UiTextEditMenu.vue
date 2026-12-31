<script setup lang="ts">
import { computed } from 'vue'
import UiContextMenu from './UiContextMenu.vue'
import {
  closeTextEditMenu,
  runTextEditAction,
  textEditMenu,
  textEditMenuItems,
  type TextEditAction,
} from '../../utils/globalContextMenu'

/** 右键落在输入框 / 文本域 / 可编辑区域时的全局编辑菜单（撤销 / 重做 / 剪切 / 复制 / 粘贴 / 全选） */
const menu = computed(() => textEditMenu.value)
const items = computed(() => (menu.value ? textEditMenuItems(menu.value) : []))

function handleSelect(key: string) {
  runTextEditAction(key as TextEditAction)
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
</template>
