import { ref } from 'vue'
import { defineStore } from 'pinia'

/** 设置弹窗的 tab 标识，与 SettingsPanels 的 PANELS 一一对应 */
export type SettingsTab = 'connections' | 'model' | 'agents' | 'rules' | 'security' | 'ide'

/** IDE 设置弹窗默认落在「界面」tab：这个入口就是给界面偏好用的 */
const DEFAULT_TAB: SettingsTab = 'ide'

/**
 * IDE 设置弹窗的开关与当前 tab。
 *
 * 顶栏齿轮与各处的「去设置」链接（例如控制台终端的「已隐藏 N 个 Agent 终端」）共用同一个弹窗，
 * 所以开关态放在 store 里，而不是某个组件内部。
 */
export const useIdeSettingsStore = defineStore('ideSettings', () => {
  const visible = ref(false)
  const tab = ref<SettingsTab>(DEFAULT_TAB)

  function open(nextTab: SettingsTab = DEFAULT_TAB): void {
    tab.value = nextTab
    visible.value = true
  }

  function close(): void {
    visible.value = false
  }

  return { visible, tab, open, close }
})
