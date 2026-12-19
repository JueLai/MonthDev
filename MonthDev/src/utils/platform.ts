/** 宿主平台判断：用于展示与系统文件管理器相关的文案。 */

export type HostPlatform = 'windows' | 'mac' | 'linux' | 'unknown'

export function hostPlatform(): HostPlatform {
  if (typeof navigator === 'undefined') return 'unknown'
  const value = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase()
  if (value.includes('win')) return 'windows'
  if (value.includes('mac')) return 'mac'
  if (value.includes('linux') || value.includes('x11')) return 'linux'
  return 'unknown'
}

/** 右键菜单文案：Windows 为资源管理器，macOS 为访达。 */
export function revealLabel(): string {
  const platform = hostPlatform()
  if (platform === 'mac') return '在访达中显示'
  if (platform === 'linux') return '在文件管理器中打开'
  return '在资源管理器中打开'
}
