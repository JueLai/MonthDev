/** 自举开发接口：查询自举监督状态、请求重启后端进程。 */

import type { FastifyInstance } from 'fastify'

import { HttpError } from '../lib/errors.js'
import { selfProjectId } from '../services/projects.js'
import { isSupervisedSelfDev, restartState, scheduleSelfRestart } from '../services/selfRestart.js'

export async function selfRoutes(app: FastifyInstance): Promise<void> {
  app.get('/self/status', async () => {
    const state = restartState()
    return {
      supervised: isSupervisedSelfDev(),
      project_id: selfProjectId(),
      // 已排定（含排队中）的重启：前端据此弹出遮罩，等后端重新就绪后再解锁
      restart_pending: state.stage !== 'idle',
      // 排队中（还在等 Agent 结束）还是已开始重建：界面要说清楚它在等谁
      restart_stage: state.stage,
      blocking: state.blocking.map((item) => item.label),
    }
  })

  app.post('/self/restart', async (_request, reply) => {
    if (!isSupervisedSelfDev()) {
      throw new HttpError(400, '当前不是自举监督模式启动，请用 start-self.bat 启动，或手动重启后端')
    }
    reply.code(202).send({ ok: true, message: '后端正在重启' })
    // 先让响应发出去，再通知监督进程重启；监督进程会重新构建并拉起后端。
    // 手动重启是「强制」的：直接排定，不再等任何正在跑的 Agent（排队中的也会被它接管）。
    scheduleSelfRestart(100)
  })
}
