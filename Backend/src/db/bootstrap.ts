/** Node 端自建表的初始化：只做 CREATE IF NOT EXISTS，不依赖历史 Python 迁移。 */

import { sqlite } from './client.js'

const STATEMENTS = [
  `create table if not exists projects (
    id text primary key,
    name text not null unique,
    description text not null default '',
    source_type text not null,
    source_value text not null,
    language text not null,
    files integer not null,
    logo_url text not null default '',
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists git_credentials (
    project_id text not null references projects(id) on delete cascade,
    repo text not null,
    remote text not null,
    auth_type text not null,
    username text not null,
    secret text not null,
    key_path text not null,
    passphrase text not null,
    primary key (project_id, repo, remote)
  )`,
  `create table if not exists db_connections (
    id text primary key,
    project_id text not null default '',
    name text not null,
    driver text not null,
    host text not null,
    port integer not null,
    database text not null,
    file_path text not null,
    username text not null,
    password text not null,
    read_only integer not null,
    created_at text not null,
    updated_at text not null,
    unique (project_id, name)
  )`,
  `create table if not exists api_test_secrets (
    project_id text not null references projects(id) on delete cascade,
    scope text not null,
    name text not null,
    value text not null,
    primary key (project_id, scope, name)
  )`,
  `create table if not exists ssh_hosts (
    id text primary key,
    name text not null,
    host text not null,
    port integer not null,
    username text not null,
    auth_type text not null,
    key_path text not null,
    password text not null,
    remote_dir text not null,
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists ai_models (
    id text primary key,
    name text not null,
    base_url text not null,
    model text not null,
    api_key text not null,
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists gitea_instances (
    id text primary key,
    name text not null,
    base_url text not null,
    auth_type text not null,
    username text not null,
    secret text not null,
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists agents (
    id text primary key,
    name text not null unique,
    role text not null default '',
    color text not null default 'blue',
    description text not null default '',
    system_prompt text not null default '',
    tools text not null default '[]',
    model_id text not null default '',
    slug text not null default '',
    kind text not null default 'custom',
    month integer not null default 0,
    enabled integer not null default 1,
    context_window integer not null default 0,
    thinking text not null default '',
    reasoning_effort text not null default '',
    max_steps integer not null default 0,
    permissions text not null default '{}',
    sort_order integer not null default 0,
    builtin integer not null default 0,
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists project_tasks (
    id text primary key,
    project_id text not null references projects(id) on delete cascade,
    title text not null,
    description text not null default '',
    status text not null default 'todo',
    priority text not null default 'medium',
    source text not null default 'manual',
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists agent_runs (
    id text primary key,
    project_id text not null references projects(id) on delete cascade,
    task_id text not null,
    agent_name text not null,
    agent_role text not null,
    agent_color text not null,
    status text not null,
    task_title text not null,
    task_snapshot text not null,
    model text not null,
    tokens_in integer not null,
    tokens_out integer not null,
    error text not null,
    created_by text not null,
    created_at text not null,
    updated_at text not null,
    ended_at text not null
  )`,
  `create table if not exists agent_run_steps (
    run_id text not null references agent_runs(id) on delete cascade,
    seq integer not null,
    type text not null,
    payload text not null,
    created_at text not null,
    primary key (run_id, seq)
  )`,
  `create table if not exists agent_run_summaries (
    run_id text primary key references agent_runs(id) on delete cascade,
    project_id text not null,
    task_id text not null,
    task_title text not null,
    summary text not null,
    files_changed text not null,
    decisions text not null,
    open_questions text not null,
    verification text not null,
    next_steps text not null,
    created_at text not null
  )`,
  `create table if not exists ai_chat_sessions (
    id text primary key,
    project_id text not null references projects(id) on delete cascade,
    scope text not null default 'code',
    title text not null default '',
    model_id text not null default '',
    mode text not null default 'agent',
    approval_mode text not null default 'ask',
    tokens_in integer not null default 0,
    tokens_out integer not null default 0,
    pinned integer not null default 0,
    context_summary text not null default '',
    context_summary_seq integer not null default 0,
    context_summary_tokens integer not null default 0,
    context_compressed_at text not null default '',
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists ai_chat_messages (
    id text primary key,
    session_id text not null references ai_chat_sessions(id) on delete cascade,
    seq integer not null,
    role text not null,
    content text not null default '',
    model_content text not null default '',
    raw_messages text not null default '[]',
    images text not null default '[]',
    blocks text not null default '[]',
    status text not null default 'done',
    error text not null default '',
    model_id text not null default '',
    tokens_in integer not null default 0,
    tokens_out integer not null default 0,
    cache_hit_tokens integer not null default 0,
    cache_miss_tokens integer not null default 0,
    context_tokens integer not null default 0,
    context_system_tokens integer not null default 0,
    context_tool_tokens integer not null default 0,
    api_duration_ms integer not null default 0,
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists app_settings (
    key text primary key,
    value text not null,
    updated_at text not null
  )`,
  `create table if not exists ai_chat_drafts (
    project_id text not null references projects(id) on delete cascade,
    draft_key text not null,
    content text not null default '',
    references_json text not null default '[]',
    skill_json text not null default '',
    images_json text not null default '[]',
    updated_at text not null,
    primary key (project_id, draft_key)
  )`,
  `create table if not exists prompt_versions (
    id integer primary key autoincrement,
    key text not null,
    content text not null,
    note text not null default '',
    created_at text not null
  )`,
  `create index if not exists ix_prompt_versions_key_id on prompt_versions (key, id desc)`,
  `create index if not exists ix_ai_chat_sessions_project_id on ai_chat_sessions (project_id, updated_at)`,
  `create unique index if not exists ux_ai_chat_messages_session_seq on ai_chat_messages (session_id, seq)`,
  `create index if not exists ix_project_tasks_project_id on project_tasks (project_id)`,
  `create index if not exists ix_agent_runs_project_id on agent_runs (project_id)`,
  `create index if not exists ix_agent_runs_status on agent_runs (status)`,
  `create index if not exists ix_agent_runs_task_id on agent_runs (task_id)`,
  `create index if not exists ix_agent_run_summaries_project_id on agent_run_summaries (project_id)`,
  `create index if not exists ix_agent_run_summaries_task_id on agent_run_summaries (task_id)`,
]

/** 历史库的 projects 表可能缺少增量列，这里做列补齐。 */
function ensureProjectColumns(): void {
  const table = sqlite
    .prepare("select name from sqlite_master where type = 'table' and name = 'projects'")
    .get()
  if (!table) return

  const columns = sqlite.prepare('pragma table_info(projects)').all() as Array<{ name: string }>
  if (!columns.some((column) => column.name === 'logo_url')) {
    sqlite.exec("alter table projects add column logo_url text not null default ''")
  }
  if (!columns.some((column) => column.name === 'description')) {
    sqlite.exec("alter table projects add column description text not null default ''")
  }
}

/** ai_models 的生成参数列是后加的，历史库在这里补齐。 */
function ensureAiModelColumns(): void {
  const table = sqlite
    .prepare("select name from sqlite_master where type = 'table' and name = 'ai_models'")
    .get()
  if (!table) return

  const columns = sqlite.prepare('pragma table_info(ai_models)').all() as Array<{ name: string }>
  const has = (name: string) => columns.some((column) => column.name === name)
  if (!has('temperature')) sqlite.exec('alter table ai_models add column temperature real')
  if (!has('top_p')) sqlite.exec('alter table ai_models add column top_p real')
  if (!has('max_tokens')) sqlite.exec('alter table ai_models add column max_tokens integer')
  if (!has('context_window')) sqlite.exec('alter table ai_models add column context_window integer')
  if (!has('compact_ratio')) sqlite.exec('alter table ai_models add column compact_ratio real')
  if (!has('compact_tokens')) sqlite.exec('alter table ai_models add column compact_tokens integer')
  if (!has('thinking')) {
    sqlite.exec("alter table ai_models add column thinking text not null default ''")
  }
  if (!has('reasoning_effort')) {
    sqlite.exec("alter table ai_models add column reasoning_effort text not null default ''")
  }
  // 连接池化：启用状态、全局默认标记、接口方言与最近一次连通性测试结果
  if (!has('enabled')) {
    sqlite.exec('alter table ai_models add column enabled integer not null default 1')
  }
  if (!has('is_default')) {
    sqlite.exec('alter table ai_models add column is_default integer not null default 0')
  }
  if (!has('kind')) {
    sqlite.exec("alter table ai_models add column kind text not null default 'openai'")
  }
  if (!has('last_checked_at')) {
    sqlite.exec("alter table ai_models add column last_checked_at text not null default ''")
  }
  if (!has('last_check_error')) {
    sqlite.exec("alter table ai_models add column last_check_error text not null default ''")
  }
}

/** 已有连接但没有全局默认时，把最早创建的一条设为默认（幂等）。 */
function ensureDefaultAiModel(): void {
  const total = sqlite.prepare('select count(*) as count from ai_models').get() as
    | { count: number }
    | undefined
  if (!total?.count) return
  const hasDefault = sqlite.prepare('select 1 from ai_models where is_default = 1 limit 1').get()
  if (hasDefault) return
  sqlite.exec(
    'update ai_models set is_default = 1 where id = (select id from ai_models order by created_at asc limit 1)'
  )
}

/** ai_chat_messages 的用量明细列是后加的，历史库在这里补齐。 */
function ensureAiChatMessageColumns(): void {
  const table = sqlite
    .prepare("select name from sqlite_master where type = 'table' and name = 'ai_chat_messages'")
    .get()
  if (!table) return

  const columns = sqlite.prepare('pragma table_info(ai_chat_messages)').all() as Array<{ name: string }>
  const has = (name: string) => columns.some((column) => column.name === name)
  if (!has('cache_hit_tokens')) {
    sqlite.exec('alter table ai_chat_messages add column cache_hit_tokens integer not null default 0')
  }
  if (!has('cache_miss_tokens')) {
    sqlite.exec('alter table ai_chat_messages add column cache_miss_tokens integer not null default 0')
  }
  if (!has('context_tokens')) {
    sqlite.exec('alter table ai_chat_messages add column context_tokens integer not null default 0')
  }
  if (!has('context_system_tokens')) {
    sqlite.exec(
      'alter table ai_chat_messages add column context_system_tokens integer not null default 0'
    )
  }
  if (!has('context_tool_tokens')) {
    sqlite.exec(
      'alter table ai_chat_messages add column context_tool_tokens integer not null default 0'
    )
  }
  if (!has('api_duration_ms')) {
    sqlite.exec('alter table ai_chat_messages add column api_duration_ms integer not null default 0')
  }
  if (!has('model_content')) {
    sqlite.exec("alter table ai_chat_messages add column model_content text not null default ''")
  }
  if (!has('raw_messages')) {
    sqlite.exec("alter table ai_chat_messages add column raw_messages text not null default '[]'")
  }
}

/** ai_chat_sessions 的置顶列是后加的，历史库在这里补齐。 */
function ensureAiChatSessionColumns(): void {
  const table = sqlite
    .prepare("select name from sqlite_master where type = 'table' and name = 'ai_chat_sessions'")
    .get()
  if (!table) return

  const columns = sqlite.prepare('pragma table_info(ai_chat_sessions)').all() as Array<{ name: string }>
  const has = (name: string) => columns.some((column) => column.name === name)
  if (!has('pinned')) {
    sqlite.exec('alter table ai_chat_sessions add column pinned integer not null default 0')
  }
  if (!has('scope')) {
    sqlite.exec("alter table ai_chat_sessions add column scope text not null default 'code'")
  }
  if (!has('context_summary')) {
    sqlite.exec("alter table ai_chat_sessions add column context_summary text not null default ''")
  }
  if (!has('context_summary_seq')) {
    sqlite.exec('alter table ai_chat_sessions add column context_summary_seq integer not null default 0')
  }
  if (!has('context_summary_tokens')) {
    sqlite.exec(
      'alter table ai_chat_sessions add column context_summary_tokens integer not null default 0'
    )
  }
  if (!has('context_compressed_at')) {
    sqlite.exec(
      "alter table ai_chat_sessions add column context_compressed_at text not null default ''"
    )
  }
}

/** agents 的分类与治理列（kind / month / 上下文 / 思考强度 / 权限）是后加的，历史库在这里补齐。 */
function ensureAgentColumns(): void {
  const table = sqlite
    .prepare("select name from sqlite_master where type = 'table' and name = 'agents'")
    .get()
  if (!table) return

  const columns = sqlite.prepare('pragma table_info(agents)').all() as Array<{ name: string }>
  const has = (name: string) => columns.some((column) => column.name === name)
  if (!has('slug')) sqlite.exec("alter table agents add column slug text not null default ''")
  if (!has('kind')) sqlite.exec("alter table agents add column kind text not null default 'custom'")
  if (!has('month')) sqlite.exec('alter table agents add column month integer not null default 0')
  if (!has('enabled')) sqlite.exec('alter table agents add column enabled integer not null default 1')
  if (!has('context_window')) {
    sqlite.exec('alter table agents add column context_window integer not null default 0')
  }
  if (!has('thinking')) sqlite.exec("alter table agents add column thinking text not null default ''")
  if (!has('reasoning_effort')) {
    sqlite.exec("alter table agents add column reasoning_effort text not null default ''")
  }
  if (!has('max_steps')) {
    sqlite.exec('alter table agents add column max_steps integer not null default 0')
  }
  if (!has('permissions')) {
    sqlite.exec("alter table agents add column permissions text not null default '{}'")
  }
  if (!has('sort_order')) {
    sqlite.exec('alter table agents add column sort_order integer not null default 0')
  }
  // 老的 builtin（chat/plan/dev/test/review/ops）统一归到子代理，slug 用 id 兜底
  sqlite.exec("update agents set kind = 'subagent' where builtin = 1 and kind = 'custom'")
  sqlite.exec("update agents set slug = id where slug = ''")
}

/**
 * db_connections 从“全局连接”改为“按项目隔离的连接”：
 * 补齐 project_id 列，并把 name 上的全局唯一约束换成 (project_id, name)。
 * 历史表上的全局唯一约束 SQLite 无法直接删除，只能整表重建；旧记录 project_id 置空（视为未归属项目的连接）。
 */
function ensureDbConnectionProject(): void {
  const table = sqlite
    .prepare("select name from sqlite_master where type = 'table' and name = 'db_connections'")
    .get()
  if (!table) return

  const columns = sqlite.prepare('pragma table_info(db_connections)').all() as Array<{ name: string }>
  if (columns.some((column) => column.name === 'project_id')) return

  sqlite.exec('begin')
  try {
    sqlite.exec(`create table db_connections_migrating (
      id text primary key,
      project_id text not null default '',
      name text not null,
      driver text not null,
      host text not null,
      port integer not null,
      database text not null,
      file_path text not null,
      username text not null,
      password text not null,
      read_only integer not null,
      created_at text not null,
      updated_at text not null,
      unique (project_id, name)
    )`)
    sqlite.exec(`insert into db_connections_migrating
      (id, project_id, name, driver, host, port, database, file_path, username, password, read_only, created_at, updated_at)
      select id, '', name, driver, host, port, database, file_path, username, password, read_only, created_at, updated_at
      from db_connections`)
    sqlite.exec('drop table db_connections')
    sqlite.exec('alter table db_connections_migrating rename to db_connections')
    sqlite.exec('commit')
  } catch (error) {
    sqlite.exec('rollback')
    throw error
  }
}

/**
 * db_connections 从「按项目隔离」回到「全局」：
 * 把 project_id 非空的历史行归并到全局作用域（project_id = ''）；
 * 归并后重名的追加 (2)/(3) 后缀，避免撞上 (project_id, name) 唯一约束；幂等（全空时直接返回）。
 */
function ensureDbConnectionsGlobal(): void {
  const table = sqlite
    .prepare("select name from sqlite_master where type = 'table' and name = 'db_connections'")
    .get()
  if (!table) return

  const columns = sqlite.prepare('pragma table_info(db_connections)').all() as Array<{ name: string }>
  if (!columns.some((column) => column.name === 'project_id')) return

  const scoped = sqlite
    .prepare("select id, name from db_connections where project_id != '' order by created_at, id")
    .all() as Array<{ id: string; name: string }>
  if (!scoped.length) return

  const taken = new Set(
    (
      sqlite.prepare("select name from db_connections where project_id = ''").all() as Array<{
        name: string
      }>
    ).map((row) => row.name)
  )
  const update = sqlite.prepare('update db_connections set project_id = ?, name = ? where id = ?')

  sqlite.exec('begin')
  try {
    for (const row of scoped) {
      let name = row.name
      let suffix = 2
      while (taken.has(name)) {
        name = `${row.name} (${suffix})`
        suffix += 1
      }
      taken.add(name)
      update.run('', name, row.id)
    }
    sqlite.exec('commit')
  } catch (error) {
    sqlite.exec('rollback')
    throw error
  }
}

export function ensureSchema(): void {
  for (const statement of STATEMENTS) sqlite.exec(statement)
  ensureProjectColumns()
  ensureAiModelColumns()
  ensureDefaultAiModel()
  ensureAiChatMessageColumns()
  ensureAiChatSessionColumns()
  ensureAgentColumns()
  ensureDbConnectionProject()
  ensureDbConnectionsGlobal()
}
