/**
 * 现有 SQLite 表结构的 Drizzle 只读镜像。
 *
 * 重要：这里只是"读取镜像"，权威结构由 src/db/bootstrap.ts 的建表与列补齐逻辑维护。
 * 不要对这份 schema 执行 drizzle-kit push，否则会绕过启动迁移并改动线上表。
 */

import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

// 运行时保护：drizzle-kit 加载 schema 时直接中止，防止误执行 push 修改表结构
if (process.argv.some((arg) => /drizzle-kit/i.test(arg))) {
  throw new Error(
    'schema.ts 只是 SQLite 表结构的只读镜像，禁止通过 drizzle-kit 修改数据库；请修改 src/db/bootstrap.ts 并走启动时建表/补列流程。'
  )
}

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
  sourceType: text('source_type').notNull(),
  sourceValue: text('source_value').notNull(),
  language: text('language').notNull(),
  files: integer('files').notNull(),
  logoUrl: text('logo_url').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const gitCredentials = sqliteTable(
  'git_credentials',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    repo: text('repo').notNull(),
    remote: text('remote').notNull(),
    authType: text('auth_type').notNull(),
    username: text('username').notNull(),
    secret: text('secret').notNull(),
    keyPath: text('key_path').notNull(),
    passphrase: text('passphrase').notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.repo, table.remote] })]
)

export const dbConnections = sqliteTable('db_connections', {
  id: text('id').primaryKey(),
  /** 连接归属的项目；项目之间互不可见，空串表示历史遗留的未归属连接 */
  projectId: text('project_id').notNull().default(''),
  name: text('name').notNull(),
  driver: text('driver').notNull(),
  host: text('host').notNull(),
  port: integer('port').notNull(),
  database: text('database').notNull(),
  filePath: text('file_path').notNull(),
  username: text('username').notNull(),
  password: text('password').notNull(),
  readOnly: integer('read_only', { mode: 'boolean' }).notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const apiTestSecrets = sqliteTable(
  'api_test_secrets',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
    name: text('name').notNull(),
    value: text('value').notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.scope, table.name] })]
)

export const sshHosts = sqliteTable('ssh_hosts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  host: text('host').notNull(),
  port: integer('port').notNull(),
  username: text('username').notNull(),
  authType: text('auth_type').notNull(),
  keyPath: text('key_path').notNull(),
  password: text('password').notNull(),
  remoteDir: text('remote_dir').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const giteaInstances = sqliteTable('gitea_instances', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  authType: text('auth_type').notNull(),
  username: text('username').notNull(),
  secret: text('secret').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const aiModels = sqliteTable('ai_models', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  model: text('model').notNull(),
  apiKey: text('api_key').notNull(),
  temperature: real('temperature'),
  topP: real('top_p'),
  maxTokens: integer('max_tokens'),
  contextWindow: integer('context_window'),
  compactRatio: real('compact_ratio'),
  compactTokens: integer('compact_tokens'),
  thinking: text('thinking').notNull().default(''),
  reasoningEffort: text('reasoning_effort').notNull().default(''),
  /** 1 = 启用；停用的连接不出现在模型选择器 */
  enabled: integer('enabled').notNull().default(1),
  /** 1 = 全局默认连接 */
  isDefault: integer('is_default').notNull().default(0),
  /** 接口方言，默认 openai */
  kind: text('kind').notNull().default('openai'),
  /** 最近一次连通性测试时间与失败原因 */
  lastCheckedAt: text('last_checked_at').notNull().default(''),
  lastCheckError: text('last_check_error').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const projectTasks = sqliteTable(
  'project_tasks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: text('status').notNull().default('todo'),
    priority: text('priority').notNull().default('medium'),
    source: text('source').notNull().default('manual'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('ix_project_tasks_project_id').on(table.projectId)]
)

/** 统一 Agent 注册表：名称、职责、系统提示词与注入工具。 */
export const agents = sqliteTable('agents', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  role: text('role').notNull().default(''),
  color: text('color').notNull().default('blue'),
  description: text('description').notNull().default(''),
  systemPrompt: text('system_prompt').notNull().default(''),
  tools: text('tools', { mode: 'json' }).$type<string[]>().notNull(),
  modelId: text('model_id').notNull().default(''),
  /** 稳定标识：内置 Agent 用英文键（如 july），自定义 Agent 与其 id 相同 */
  slug: text('slug').notNull().default(''),
  /** main = 内置主 Agent（一月到十二月）；subagent = 子代理；custom = 用户自定义 */
  kind: text('kind').notNull().default('custom'),
  /** 主 Agent 的月份槽位（1-12），其他类型为 0 */
  month: integer('month').notNull().default(0),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  /** 上下文长度上限，0 表示继承连接配置 */
  contextWindow: integer('context_window').notNull().default(0),
  /** 思考模式（''=继承, enabled, disabled）与思考强度（''=继承, low/medium/high/max） */
  thinking: text('thinking').notNull().default(''),
  reasoningEffort: text('reasoning_effort').notNull().default(''),
  /** 单轮最大执行步数，0 表示继承全局默认（.env 的 AGENT_MAX_STEPS / CHAT_MAX_STEPS） */
  maxSteps: integer('max_steps').notNull().default(0),
  /** 权限：只读、可写路径前缀、命令策略、联网 */
  permissions: text('permissions', { mode: 'json' })
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  sortOrder: integer('sort_order').notNull().default(0),
  builtin: integer('builtin', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const agentRuns = sqliteTable(
  'agent_runs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    taskId: text('task_id').notNull(),
    agentName: text('agent_name').notNull(),
    agentRole: text('agent_role').notNull(),
    agentColor: text('agent_color').notNull(),
    status: text('status').notNull(),
    taskTitle: text('task_title').notNull(),
    taskSnapshot: text('task_snapshot', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull(),
    model: text('model').notNull(),
    tokensIn: integer('tokens_in').notNull(),
    tokensOut: integer('tokens_out').notNull(),
    error: text('error').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    endedAt: text('ended_at').notNull(),
  },
  (table) => [
    index('ix_agent_runs_project_id').on(table.projectId),
    index('ix_agent_runs_status').on(table.status),
    index('ix_agent_runs_task_id').on(table.taskId),
  ]
)

export const agentRunSteps = sqliteTable(
  'agent_run_steps',
  {
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.seq] })]
)

export const agentRunSummaries = sqliteTable(
  'agent_run_summaries',
  {
    runId: text('run_id')
      .primaryKey()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    projectId: text('project_id').notNull(),
    taskId: text('task_id').notNull(),
    taskTitle: text('task_title').notNull(),
    summary: text('summary').notNull(),
    filesChanged: text('files_changed', { mode: 'json' }).$type<string[]>().notNull(),
    decisions: text('decisions', { mode: 'json' }).$type<Record<string, unknown>[]>().notNull(),
    openQuestions: text('open_questions', { mode: 'json' }).$type<string[]>().notNull(),
    verification: text('verification').notNull(),
    nextSteps: text('next_steps').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('ix_agent_run_summaries_project_id').on(table.projectId),
    index('ix_agent_run_summaries_task_id').on(table.taskId),
  ]
)

/** AI 对话的会话元数据：scope 区分代码页（code）与文档页（docs）。 */
export const aiChatSessions = sqliteTable(
  'ai_chat_sessions',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull().default('code'),
    title: text('title').notNull().default(''),
    modelId: text('model_id').notNull().default(''),
    mode: text('mode').notNull().default('agent'),
    approvalMode: text('approval_mode').notNull().default('ask'),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    contextSummary: text('context_summary').notNull().default(''),
    contextSummarySeq: integer('context_summary_seq').notNull().default(0),
    contextSummaryTokens: integer('context_summary_tokens').notNull().default(0),
    contextCompressedAt: text('context_compressed_at').notNull().default(''),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('ix_ai_chat_sessions_project_id').on(table.projectId, table.updatedAt),
  ]
)

/** 代码页 AI 对话的输入框草稿：按 项目 + 会话（未落库的新对话用 new）各存一份。 */
export const aiChatDrafts = sqliteTable(
  'ai_chat_drafts',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    draftKey: text('draft_key').notNull(),
    content: text('content').notNull().default(''),
    referencesJson: text('references_json').notNull().default('[]'),
    skillJson: text('skill_json').notNull().default(''),
    imagesJson: text('images_json').notNull().default('[]'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.draftKey] })],
)

/** 代码页 AI 对话的消息：blocks 存渲染块 JSON（文本、工具卡片与审批状态）。 */
export const aiChatMessages = sqliteTable(
  'ai_chat_messages',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => aiChatSessions.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    role: text('role').notNull(),
    content: text('content').notNull().default(''),
    /** 本轮用户消息实际发送给模型的文本，用于多轮前缀缓存一致 */
    modelContent: text('model_content').notNull().default(''),
    /** 本轮 assistant/tool 原样模型消息，供下一轮历史原样回放并命中前缀缓存 */
    rawMessages: text('raw_messages', { mode: 'json' }).$type<Record<string, unknown>[]>().notNull(),
    images: text('images', { mode: 'json' }).$type<Record<string, unknown>[]>().notNull(),
    blocks: text('blocks', { mode: 'json' }).$type<Record<string, unknown>[]>().notNull(),
    status: text('status').notNull().default('done'),
    error: text('error').notNull().default(''),
    modelId: text('model_id').notNull().default(''),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    cacheHitTokens: integer('cache_hit_tokens').notNull().default(0),
    cacheMissTokens: integer('cache_miss_tokens').notNull().default(0),
    contextTokens: integer('context_tokens').notNull().default(0),
    contextSystemTokens: integer('context_system_tokens').notNull().default(0),
    contextToolTokens: integer('context_tool_tokens').notNull().default(0),
    apiDurationMs: integer('api_duration_ms').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('ux_ai_chat_messages_session_seq').on(table.sessionId, table.seq),
  ]
)
