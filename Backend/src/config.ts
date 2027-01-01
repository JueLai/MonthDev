import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { config as loadEnv } from 'dotenv'
import { z } from 'zod'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(HERE, '..')
const REPO_ROOT = path.resolve(PROJECT_ROOT, '..')

// 配置文件优先级：显式指定 > 仓库根 .env
const envCandidates = [
  process.env.MONTHDEV_ENV_FILE,
  path.join(REPO_ROOT, '.env'),
].filter((candidate): candidate is string => Boolean(candidate))

const envFile = envCandidates.find((candidate) => existsSync(candidate))
if (envFile) {
  loadEnv({ path: envFile })
}

function defaultDataDir(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'MonthDev', 'data')
  }
  return path.join(os.homedir(), '.local', 'share', 'MonthDev', 'data')
}

function parseOrigins(raw: string | undefined): string[] {
  const fallback = ['http://localhost:5173', 'http://127.0.0.1:5173']
  if (!raw?.trim()) return fallback
  try {
    const value: unknown = JSON.parse(raw)
    if (Array.isArray(value)) {
      const items = value.filter((item): item is string => typeof item === 'string')
      if (items.length) return items
    }
  } catch {
    // 不是 JSON 时按逗号分隔处理
  }
  const items = raw.split(',').map((item) => item.trim()).filter(Boolean)
  return items.length ? items : fallback
}

const EnvSchema = z.object({
  APP_NAME: z.string().min(1).default('MonthDev API'),
  APP_VERSION: z.string().min(1).default('0.1.0'),
  DEBUG: z
    .string()
    .optional()
    .transform((value) => value === 'true' || value === '1'),
  HOST: z.string().min(1).default('127.0.0.1'),
  // 默认 8100，与前端 Vite 代理默认目标保持一致
  PORT: z.coerce.number().int().min(1).max(65535).default(8100),
  DATA_DIR: z.string().optional(),
  LOG_DIR: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  CORS_ORIGINS: z.string().optional(),
  WORKSPACE_ROOT: z.string().optional(),
  CREDENTIAL_KEY: z.string().optional(),
  GIT_EXECUTABLE: z.string().optional(),
  GIT_SSL_BACKEND: z.string().default('schannel'),
  GIT_CLONE_TIMEOUT: z.coerce.number().int().positive().default(300),
  GIT_CLONE_RETRIES: z.coerce.number().int().positive().default(3),
  GIT_CLONE_DEPTH: z.coerce.number().int().min(0).default(0),
  API_TEST_TIMEOUT: z.coerce.number().int().positive().default(30),
  API_TEST_MAX_RESPONSE: z.coerce.number().int().positive().default(2 * 1024 * 1024),
  API_TEST_MAX_SESSIONS: z.coerce.number().int().positive().default(4),
  API_TEST_HISTORY: z.coerce.number().int().positive().default(50),
  API_TEST_SESSION_MAX: z.coerce.number().int().positive().default(300),

  // Agent 运行时：当前仅实现本机执行
  EXECUTION_BACKEND: z.string().default('local'),
  AGENT_BASE_URL: z.string().default(''),
  AGENT_API_KEY: z.string().default(''),
  AGENT_MODEL: z.string().default(''),
  AGENT_TEMPERATURE: z.coerce.number().default(0.2),
  AGENT_MAX_STEPS: z.coerce.number().int().positive().default(30),
  CHAT_MAX_STEPS: z.coerce.number().int().positive().default(200),
  AGENT_TIMEOUT: z.coerce.number().int().positive().default(900),
  AGENT_COMMAND_TIMEOUT: z.coerce.number().int().positive().default(120),
  AGENT_MAX_OUTPUT: z.coerce.number().int().positive().default(200_000),
  AGENT_MAX_FILE_BYTES: z.coerce.number().int().positive().default(400_000),
  AGENT_MAX_RUNS: z.coerce.number().int().positive().default(2),

  // 代码页 AI 对话上下文压缩：默认窗口、触发比例、输出预留与工具结果限制
  CHAT_CONTEXT_WINDOW: z.coerce.number().int().min(1000).max(2_000_000).default(1_000_000),
  CHAT_CONTEXT_COMPACT_RATIO: z.coerce.number().min(0.3).max(0.95).default(0.75),
  CHAT_CONTEXT_OUTPUT_RESERVE: z.coerce.number().int().positive().default(8192),
  CHAT_CONTEXT_SAFETY_BUFFER: z.coerce.number().int().positive().default(4096),
  CHAT_CONTEXT_TOOL_RESULT_TOKENS: z.coerce.number().int().positive().default(8000),
  CHAT_CONTEXT_KEEP_TOOL_RESULTS: z.coerce.number().int().min(0).default(3),
  CHAT_CONTEXT_KEEP_IMAGE_TURNS: z.coerce.number().int().min(0).default(2),
  CHAT_CONTEXT_IMAGE_TOKEN_BUDGET: z.coerce.number().int().min(0).default(24000),
  CHAT_CONTEXT_KEEP_RECENT_RATIO: z.coerce.number().min(0.1).max(0.6).default(0.35),
  CHAT_CONTEXT_SUMMARY_TOKENS: z.coerce.number().int().positive().default(2048),
})

const parsed = EnvSchema.parse(process.env)

const explicitUrl = parsed.DATABASE_URL?.trim() ?? ''
if (explicitUrl && !explicitUrl.startsWith('sqlite')) {
  throw new Error(
    `当前仅支持 SQLite，DATABASE_URL=${explicitUrl}。请留空或在 .env 中注释掉。`
  )
}

// 相对路径统一以仓库根目录为基准，避免受启动时 cwd 影响
const rawDataDir = parsed.DATA_DIR?.trim() ?? ''
const dataDir = rawDataDir ? path.resolve(REPO_ROOT, rawDataDir) : defaultDataDir()

// 日志默认落在 Backend/logs（已被 .gitignore 的 *.log 忽略），方便排查时直接读文件
const rawLogDir = parsed.LOG_DIR?.trim() ?? ''
const logDir = rawLogDir ? path.resolve(REPO_ROOT, rawLogDir) : path.join(PROJECT_ROOT, 'logs')

export const settings = {
  appName: parsed.APP_NAME,
  appVersion: parsed.APP_VERSION,
  debug: parsed.DEBUG,
  host: parsed.HOST,
  port: parsed.PORT,
  dataDir,
  logDir,
  dbPath: path.join(dataDir, 'monthdev.db'),
  workspaceRoot: path.resolve(parsed.WORKSPACE_ROOT?.trim() || path.join(REPO_ROOT, 'WorkSpace')),
  /** 文档页的本地文档库：独立于项目，随数据目录存放 */
  docsWorkspaceDir: path.join(dataDir, 'docs'),
  logoDir: path.join(dataDir, 'logos'),
  /** 导航页快捷链接的 favicon 缓存目录 */
  faviconDir: path.join(dataDir, 'favicons'),
  chatAttachmentDir: path.join(dataDir, 'chat-attachments'),
  /** 全局规则目录：用户级 rule，随数据目录备份 */
  globalRulesDir: path.join(dataDir, 'rules'),
  corsOrigins: parseOrigins(parsed.CORS_ORIGINS),
  credentialKey: parsed.CREDENTIAL_KEY?.trim() ?? '',
  repoRoot: REPO_ROOT,

  // 文件与文档
  maxFileSize: 2 * 1024 * 1024,
  maxAssetSize: 5 * 1024 * 1024,
  /** 从系统拖入文件树上传时的单文件上限 */
  maxUploadSize: 32 * 1024 * 1024,
  maxTreeNodes: 5000,
  maxTreeDepth: 20,
  /** 项目文档目录名（表示由 MonthDev 管理的文档）；旧的 docs/ 只做迁移入口，不再自动写入 */
  docRoot: 'md-docs',
  /** 早期的文档目录名：仅用于检测旧目录并提供迁移入口 */
  legacyDocRoot: 'docs',
  docAssetsDir: 'assets',
  docLibraryMarker: '.monthdev-docs',
  docDefaultCategories: ['design', 'dev', 'api', 'test'],
  docExtensions: ['.md', '.txt'],
  imageExtensions: ['.png', '.jpg', '.jpeg', '.gif', '.webp'],
  ignoredDirs: [
    '.git',
    '.svn',
    'node_modules',
    '.venv',
    'venv',
    '__pycache__',
    'dist',
    'build',
    '.idea',
    '.vscode',
    '.next',
    '.nuxt',
    'target',
  ],

  // git
  gitExecutable: parsed.GIT_EXECUTABLE?.trim() || 'git',
  gitSslBackend: parsed.GIT_SSL_BACKEND,
  gitCloneTimeout: parsed.GIT_CLONE_TIMEOUT,
  gitCloneRetries: parsed.GIT_CLONE_RETRIES,
  gitCloneDepth: parsed.GIT_CLONE_DEPTH,

  // 接口测试
  apiTestTimeout: parsed.API_TEST_TIMEOUT,
  apiTestMaxResponse: parsed.API_TEST_MAX_RESPONSE,
  apiTestMaxSessions: parsed.API_TEST_MAX_SESSIONS,
  apiTestHistory: parsed.API_TEST_HISTORY,
  apiTestSessionMax: parsed.API_TEST_SESSION_MAX,

  // Agent
  executionBackend: parsed.EXECUTION_BACKEND,
  agentBaseUrl: parsed.AGENT_BASE_URL,
  agentApiKey: parsed.AGENT_API_KEY,
  agentModel: parsed.AGENT_MODEL,
  agentTemperature: parsed.AGENT_TEMPERATURE,
  agentMaxSteps: parsed.AGENT_MAX_STEPS,
  chatMaxSteps: parsed.CHAT_MAX_STEPS,
  agentTimeout: parsed.AGENT_TIMEOUT,
  agentCommandTimeout: parsed.AGENT_COMMAND_TIMEOUT,
  agentMaxOutput: parsed.AGENT_MAX_OUTPUT,
  agentMaxFileBytes: parsed.AGENT_MAX_FILE_BYTES,
  agentMaxRuns: parsed.AGENT_MAX_RUNS,

  // 上下文压缩
  chatContextWindow: parsed.CHAT_CONTEXT_WINDOW,
  chatContextCompactRatio: parsed.CHAT_CONTEXT_COMPACT_RATIO,
  chatContextOutputReserve: parsed.CHAT_CONTEXT_OUTPUT_RESERVE,
  chatContextSafetyBuffer: parsed.CHAT_CONTEXT_SAFETY_BUFFER,
  chatContextToolResultTokens: parsed.CHAT_CONTEXT_TOOL_RESULT_TOKENS,
  chatContextKeepToolResults: parsed.CHAT_CONTEXT_KEEP_TOOL_RESULTS,
  chatContextKeepImageTurns: parsed.CHAT_CONTEXT_KEEP_IMAGE_TURNS,
  chatContextImageTokenBudget: parsed.CHAT_CONTEXT_IMAGE_TOKEN_BUDGET,
  chatContextKeepRecentRatio: parsed.CHAT_CONTEXT_KEEP_RECENT_RATIO,
  chatContextSummaryTokens: parsed.CHAT_CONTEXT_SUMMARY_TOKENS,
}

export type Settings = typeof settings
