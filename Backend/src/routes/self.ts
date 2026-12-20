/** 自举开发接口：查询自举监督状态、请求重启后端进程。 */

import type { FastifyInstance } from 'fastify'

import { HttpError } from '../lib/errors.js'
import { requestShutdown } from '../lib/lifecycle.js'
import { selfProjectId } from '../services/projects.js'

/** 只有经 scripts/self-dev.mjs 监督启动时，才允许后端自请重启。 */
function isSupervisedSelfDev(): boolean {
  return Boolean(process.send) && process.env.MONTHDEV_SELF_DEV === '1'
}

export async function selfRoutes(app: FastifyInstance): Promise<void> {
  app.get('/self/status', async () => ({
    supervised: isSupervisedSelfDev(),
    project_id: selfProjectId(),
  }))

  app.post('/self/restart', async (_request, reply) => {
    if (!isSupervisedSelfDev()) {
      throw new HttpError(400, '当前不是自举监督模式启动，请用 start-self.bat 启动，或手动重启后端')
    }
    reply.code(202).send({ ok: true, message: '后端正在重启' })
    // 先让响应发出去，再通知监督进程重启；监督进程会重新构建并拉起后端
    setTimeout(() => {
      process.send?.({ type: 'restart' })
      setTimeout(() => requestShutdown('restart'), 100)
    }, 100)
  })
}
