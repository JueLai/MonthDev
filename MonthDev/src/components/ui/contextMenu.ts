import type { Component } from 'vue'

/** 统一右键菜单的一项 */
export interface UiMenuItem {
  /** 触发 select 事件时回传的键 */
  key: string
  label: string
  /** 文字前的图标组件（lucide 图标），统一按 13px 渲染 */
  icon?: Component
  danger?: boolean
  disabled?: boolean
  /** 选中标记（显示对勾） */
  checked?: boolean
  /** 子菜单（目前只展开一层）：悬停 / 点击时在右侧弹出，选中后同样回传子项的 key */
  children?: UiMenuEntry[]
  /** 颜色色块：在文字前显示一个颜色方块（文字颜色 / 背景颜色菜单用） */
  swatch?: string
}

/** 菜单分隔线 */
export interface UiMenuSeparator {
  separator: true
}

export type UiMenuEntry = UiMenuItem | UiMenuSeparator

/** 分隔线简写，供调用方拼 items 时使用：..., SEPARATOR, ... */
export const SEPARATOR: UiMenuSeparator = { separator: true }

export function isSeparator(entry: UiMenuEntry): entry is UiMenuSeparator {
  return 'separator' in entry
}
