import { computed, ref } from 'vue'

export type ThemeMode = 'light' | 'dark'

const STORAGE_KEY = 'monthdev-theme'

function readStored(): ThemeMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export const themeMode = ref<ThemeMode>(readStored())
export const isDark = computed(() => themeMode.value === 'dark')

export function applyTheme(mode: ThemeMode) {
  themeMode.value = mode
  document.documentElement.dataset.theme = mode
  try {
    localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    // 本地存储不可用时忽略，仅当前会话生效
  }
}

export function toggleTheme() {
  applyTheme(isDark.value ? 'light' : 'dark')
}

export function readToken(name: string, fallback = ''): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

applyTheme(themeMode.value)
