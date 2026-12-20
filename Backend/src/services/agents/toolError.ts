/** Agent 工具执行过程中可预期的失败（参数错误、路径越界等），会被转成错误结果交给模型。 */

export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}
