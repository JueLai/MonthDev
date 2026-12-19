import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { parseBody } from '../lib/validate.js'
import * as service from '../services/sshHosts.js'

const SshHostSchema = z.object({
  name: z.string().default(''),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(22),
  username: z.string().default(''),
  auth_type: z.string().default('agent'),
  key_path: z.string().default(''),
  password: z.string().default(''),
  remote_dir: z.string().default(''),
})

export async function sshHostRoutes(app: FastifyInstance): Promise<void> {
  app.get('/ssh/hosts', async () => service.listHosts())

  app.post('/ssh/hosts', async (request, reply) => {
    const body = parseBody(SshHostSchema, request.body ?? {})
    const data = service.normalize(
      body.name,
      body.host,
      body.port,
      body.username,
      body.auth_type,
      body.key_path,
      body.remote_dir
    )
    return reply.code(201).send(service.createHost(data, body.password))
  })

  app.put('/ssh/hosts/:hostId', async (request) => {
    const { hostId } = request.params as { hostId: string }
    const body = parseBody(SshHostSchema, request.body ?? {})
    const data = service.normalize(
      body.name,
      body.host,
      body.port,
      body.username,
      body.auth_type,
      body.key_path,
      body.remote_dir
    )
    return service.updateHost(hostId, data, body.password)
  })

  app.delete('/ssh/hosts/:hostId', async (request, reply) => {
    const { hostId } = request.params as { hostId: string }
    service.deleteHost(hostId)
    return reply.code(204).send()
  })
}
