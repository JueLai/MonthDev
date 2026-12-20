/** 执行层接口：进程、工作区。Agent 运行时只依赖这些接口。 */

export interface CommandResult {
  command: string
  cwd: string
  exit_code: number | null
  stdout: string
  stderr: string
  duration_ms: number
  timed_out: boolean
}

export interface ProcessRunner {
  /** 返回 os/shell 等环境信息，用于注入提示词。 */
  describe(): Record<string, string>
  /**
   * 执行一次性命令并返回捕获结果；信号中止时终止进程树。
   * onData 用于把输出实时推给外部展示（例如只读终端条目），不影响返回的捕获结果。
   */
  run(
    command: string,
    cwd: string,
    timeout?: number | null,
    signal?: AbortSignal,
    onData?: (chunk: string, stream: 'stdout' | 'stderr') => void
  ): Promise<CommandResult>
}

export interface WorkspaceManager {
  /** 为一次运行准备工作区，返回实际执行目录。 */
  prepare(projectId: string, runId: string, root: string): string
  /** 运行成功后把工作区改动提交到运行分支，返回改动文件。 */
  finalize(
    projectId: string,
    runId: string,
    root: string,
    workspace: string,
    message: string
  ): { committed: boolean; files: string[] }
  /** 运行失败或取消时清理工作区。 */
  cleanup(projectId: string, runId: string, root: string, workspace: string): void
}
