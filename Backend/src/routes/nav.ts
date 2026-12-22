/** 导航页接口：代理抓取快捷链接站点的 favicon。 */

import type { FastifyInstance } from 'fastify'

import { HttpError } from '../lib/errors.js'
import { getFavicon } from '../services/navFavicon.js'

export async function navRoutes(app: FastifyInstance): Promise<void> {
  app.get('/nav/favicon', async (request, reply) => {
    const raw = (request.query as { url?: unknown } | null)?.url
    const target = typeof raw === 'string' ? raw.trim() : ''
    if (!target) throw new HttpError(400, '缺少 url 参数')

    const icon = await getFavicon(target)
    if (!icon) throw new HttpError(404, '未找到该网站的图标')

    return reply
      .header('Content-Type', icon.contentType)
      // 图标按主机名缓存，浏览器侧也缓存一天，减少重复请求
      .header('Cache-Control', 'public, max-age=86400')
      .send(icon.body)
  })
}
