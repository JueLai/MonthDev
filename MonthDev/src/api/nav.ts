import { API_BASE } from './client'

/** 站点 favicon 的后端代理地址：后端抓取并缓存，绕开跨域与防盗链。 */
export function faviconApiUrl(pageUrl: string): string {
  return `${API_BASE}/nav/favicon?url=${encodeURIComponent(pageUrl)}`
}

/** 兜底：直接向站点请求 /favicon.ico。 */
export function directFaviconUrl(host: string): string {
  return `https://${host}/favicon.ico`
}

/** 从网址里取主机名（去掉 www.），解析失败返回空串。 */
export function hostOf(pageUrl: string): string {
  try {
    return new URL(pageUrl).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}
