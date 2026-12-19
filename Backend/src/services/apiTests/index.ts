/** 接口测试：集合存储、鉴权、HTTP 断言与 WS/SSE 会话。 */

import * as httpRunner from './httpRunner.js'
import * as sessions from './sessions.js'

/** 服务退出时释放长连接与 HTTP 客户端。 */
export async function shutdown(): Promise<void> {
  await sessions.shutdownAll()
  httpRunner.shutdown()
}
