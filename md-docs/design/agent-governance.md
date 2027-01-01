# Agent 治理机制设计

> 状态：v0.3 定稿（§9 四个待定问题已按推荐方案决策，待实施）
> 历史：v0.1 的"两个治理平面"方案已废弃，由 v0.2 的"一套配置、两个作用域"取代；v0.3 定稿待定问题
> 范围：AI 连接配置、系统提示词、命令黑白名单、文件写入保护等"治理类配置"的归属划分与两级作用域方案
> 相关代码：`Backend/src/services/settings/*`、`Backend/src/services/agents/*`、`Backend/src/db/bootstrap.ts`、`MonthDev/src/components/settings/*`、`MonthDev/src/components/aichat/*`

## 1. 现状盘点：同一份全局配置，两个入口

| 配置 | 当前存储 | 作用域 | 入口 |
| --- | --- | --- | --- |
| AI 云服务连接（base_url / api_key / model / context_window / compact_ratio / compact_tokens / temperature / top_p / max_tokens / thinking / reasoning_effort） | SQLite `ai_models` | **全局** | Workbench「AI 设置」+ Workspace `/settings` |
| 系统提示词 `chat` / `terminal` | `app_settings` 键 `prompt.chat` / `prompt.terminal`，历史在 `prompt_versions` | **全局** | 同上两处 |
| 终端命令白名单 / 黑名单 | `app_settings` 键 `terminal.command_policy`（另有代码内 `HARD_BLACKLIST`） | **全局** | 同上两处 |
| 规则 | 文件：`data/rules`（全局）/ `<project>/.monthdev/rules`（项目） | 全局 + 项目 | 同上两处 |
| 技能 | 内置 `Backend/skills` / 项目 `<project>/.monthdev/skills` | 内置 + 项目 | 对话面板技能选择 |
| Agent 注册表（name / role / system_prompt / tools / model_id） | SQLite `agents` | **全局** | `/agents` 页 |
| 会话级 mode / approval_mode / model_id | SQLite `ai_chat_sessions` | 会话 | July 面板 |
| 敏感文件保护 | 代码内 `toolsWorkspace.ts: isSensitive()` | **硬编码** | 无 |

三个问题：

1. **入口重复**：`AiChatSettingsDialog.vue`（Workbench 弹窗）与 `SettingsView.vue`（Workspace `/settings` 页面）渲染同一批 `Settings*Section` 组件，同一份全局配置在两个地方暴露，改一处影响所有项目。
2. **作用域只有一个**：提示词、命令黑白名单本该跟着项目走（不同项目的语言、框架、风险面不同），现在却是全局单例，只能"所有项目一刀切"。
3. **项目级收紧能力缺失**：`isSensitive()` 只有内置规则，无法按项目收紧（例如"这个项目禁止 Agent 碰 `data/**`、`*.pem`"）；命令白名单也无法按项目差异化。

## 2. 治理模型：一套配置，两个作用域

### 2.1 两个外壳，同一套组件

不再维护两套 UI / 两套字段 / 两套校验，而是**一套配置面板组件，作用域作为 prop**：

```vue
<!-- Workspace /settings 页面：全局，写 SQLite，对所有项目生效 -->
<SettingsPanels scope="global" />

<!-- Workbench July 弹窗：项目级，写 .monthdev/，只对当前项目生效 -->
<SettingsPanels scope="project" :project-id="projectId" />
```

- **`scope="global"`（页面）**：持久化在 SQLite，是"所有项目的默认值"。
- **`scope="project"`（弹窗）**：持久化在 `<project>/.monthdev/`，是"这个项目对全局的覆盖"，**能改任何字段**（包括 api_key、上下文长度），但**绝不影响全局，也不影响其他项目**。

四个板块在两个外壳里都完整存在（见 §5），区别只在标题、来源徽标和落盘位置。

### 2.2 归属判定原则

> **全局 = 所有项目的默认值（账号与账户资产，SQLite，全局唯一）**
> **项目 = 这个项目的覆盖（跟着仓库走，可评审可共享，`.monthdev/` 文件）**

补充规则：

1. 一条配置在 A 项目被改动，只影响 A 项目；全局改动只影响"没有覆盖该字段"的项目 → 所以**继承必须是字段级的**（§2.3）。
2. 项目文件是"覆盖层"，不是"完整副本"——只写改过的字段，其余继续继承全局。
3. `HARD_BLACKLIST` 与内置 `isSensitive()` 是**不可配置下限**：全局和项目都只能收紧，不能放宽。

### 2.3 字段级继承

每个可治理字段独立三态：

| 项目文件里的状态 | 语义 |
| --- | --- |
| **键缺失** | 继承全局（`ai_models` / `app_settings`）的同名字段 |
| **有值** | 覆盖：本项目用这个值 |
| **`null`** | 显式清空：本项目不要这个字段（区别于"继承"） |

UI 上每个字段右侧一个来源徽标：

- `继承全局`（灰，hover 显示全局当前值）
- `项目覆盖`（高亮）+ `↺` 按钮 → 从项目文件删除该键，立即回到继承

效果：只想把上下文长度从 128k 调到 200k，项目文件里就只多一行 `"context_window": 200000`，其余字段（base_url、model、api_key…）继续跟着全局走，不会出现"两份配置互相漂移"。

## 3. 存储

### 3.1 全局层：SQLite（沿用 + 少量补列）

`ai_models` 表保持表名与既有列，语义从"模型列表"升级为**连接池**，仅补列：

| 列 | 说明 |
| --- | --- |
| `enabled` | 1 / 0，停用的连接不出现在模型选择器 |
| `is_default` | 1 = 全局默认连接（未指定连接时的兜底） |
| `kind` | 接口方言，默认 `openai`（预留 `anthropic` 等） |
| `last_checked_at` | 最近一次连通性测试时间 |
| `last_check_error` | 测试失败原因 |

已在列的 `context_window` / `compact_ratio` / `compact_tokens` / `temperature` / `top_p` / `max_tokens` / `thinking` / `reasoning_effort` 继续作为全局默认值；`contextCompress.ts: resolveContextWindowDetail()` 的推断链（model → inferred → default）保留，UI 继续显示 `effective_context_window` / `context_window_source`。

`app_settings` 的 `prompt.chat`、`prompt.terminal`、`terminal.command_policy` **不改结构、不迁移**，直接作为全局默认层。新增一个全局默认文件保护键 `fs.write_guard`（deny / allow，默认空 = 只用内置 `isSensitive()`）。

表结构与补列逻辑由 `Backend/src/db/bootstrap.ts` 维护，`Backend/src/db/schema.ts` 同步镜像（只读镜像，禁止 drizzle-kit push）。

**这一版不再需要任何 `project_*` 表**——项目层全部落文件（§3.2）。

### 3.2 项目层：`<project>/.monthdev/` 两个文件

| 文件 | 内容 | 是否提交 |
| --- | --- | --- |
| `.monthdev/agent.json` | 全部**非敏感**覆盖：连接 id、model、上下文长度、压缩阈值、温度等参数、提示词、命令黑白名单、文件写入保护 | **可提交**，随仓库走，可 `git diff` 评审、团队共享 |
| `.monthdev/agent.local.json` | **敏感项**：项目级 api_key 等，按 `connection_id` 索引 | **不提交**，后端自动写入 `.monthdev/.gitignore` 排除 |

这么拆的原因：本仓库现有约定是"密钥一律加密进 SQLite（`git_credentials` / `ai_models.api_key`），`.monthdev/git.json` 只放非敏感的 remotes 映射"。把明文 key 写进可提交的项目文件，等于一次 `git add .` 就永久泄露。拆开后"Workbench 里能改 apikey"依然成立，但密钥不跟着仓库跑；团队成员各自填自己的 key，其余策略（提示词、黑名单、上下文）自动同步——反而是理想的团队协作模式。

同时，这个设计顺带解决了 v0.1 遗留的"提示词是否要 git 化"问题：**提示词、黑白名单天然变成项目里可评审、可共享的文件**，不需要额外导出。

### 3.3 文件格式

`.monthdev/agent.json`：

```jsonc
{
  "version": 1,
  // 基底连接：引用全局 ai_models.id，作为字段继承的来源；空串 = 纯项目私有配置
  "connection_id": "conn_k3f9",
  // 跨机器兜底匹配键：provider 名称。connection_id 在同事机器上不存在时用它匹配全局连接
  "connection_alias": "智谱 GLM",
  // 连接与模型参数覆盖：缺键 = 继承该连接的同名字段
  "connection": {
    "model": "glm-4.6",
    "context_window": 200000,
    "compact_ratio": 0.8,
    "temperature": 0.3
  },
  // 提示词覆盖：缺键 = 继承全局 app_settings.prompt.<key>
  "prompt": {
    "chat": "你是 July（七月）……（本项目的额外约定：所有改动先跑 self_check）"
  },
  "command_policy": {
    "whitelist": ["npm run build", "git status"],
    "blacklist": ["rm -rf *"],
    "inherit_blacklist": true
  },
  "file_guard": {
    "deny": [".env", "data/**", "**/*.pem"],
    "allow": ["data/samples/**"]
  },
  // 预留（v1 不生效，见 §9 决策 1）
  "agents": {}
}
```

`.monthdev/agent.local.json`：

```jsonc
{
  "version": 1,
  "secrets": {
    // key = connection_id，值覆盖该连接的 api_key（仅本项目生效）
    "conn_k3f9": { "api_key": "sk-project-only-xxxx" }
  }
}
```

`.monthdev/.gitignore`（后端自动创建/维护）：

```
agent.local.json
```

### 3.4 解析链（先命中者生效）

| 类型 | 解析链 |
| --- | --- |
| 连接 | 会话 `ai_chat_sessions.model_id` → 项目 `connection_id`（命中全局 `ai_models.id`）→ 项目 `connection_alias`（命中全局 `ai_models.name`，跨机器共享的兜底，命中后带 warning）→ 全局 `ai_models.is_default = 1` → 最早创建的启用连接 → 报错并引导去「July 设置 / 全局」配置 |
| 连接字段 | 项目 `agent.local.json`（仅 api_key）→ 项目 `agent.json.connection.<field>` → 全局 `ai_models` 行 → 服务端默认（`settings.chatContextWindow` 等） |
| 提示词 | 项目 `agent.json.prompt.<key>` → 全局 `app_settings.prompt.<key>` → `PROMPT_DEFINITIONS[key].defaultContent` |
| 命令策略 | `HARD_BLACKLIST`（不可放行）→ 项目 `blacklist` ∪（`inherit_blacklist` ? 全局 blacklist）→ 项目 `whitelist` ∪ 全局 whitelist；**黑名单优先于白名单**（保持现有语义） |
| 文件写入 | 内置 `isSensitive()` → 全局 `fs.write_guard.deny` → 项目 `file_guard.deny` → 项目 `file_guard.allow` / 全局 `allow`（例外）→ 其余照旧走审批 |

拒绝语义速查：命令命中 deny → 直接拒绝；命中 allow → 免审批执行（现状）；文件写入命中 deny → 直接拒绝（不走审批，理由写进 tool 错误信息，便于模型放弃重试）；其余 → ask 审批。

**容错**：项目文件缺失 = 全继承（新项目天然如此，不创建文件）；JSON 损坏或字段非法 → 整份项目层忽略 + 记录 warning，回退全局，**不阻断对话**。

## 4. 生效链路（后端改造点）

新增 `Backend/src/services/agentConfig.ts`（治理配置的唯一入口）：

| 函数 | 职责 |
| --- | --- |
| `readProjectConfig(projectId)` | 解析 `agent.json` + `agent.local.json`（含容错、大小上限、schema 校验） |
| `writeProjectConfig(projectId, patch)` | 只写回被覆盖的字段；顺手维护 `.monthdev/.gitignore`；检测敏感值 |
| `writeProjectSecret(projectId, connectionId, apiKey)` | 写/清 `agent.local.json` |
| `resolveAgentConfig(projectId, { sessionModelId })` | 按 §3.4 合并出**生效配置**，并给每个字段标注 `source: 'project' \| 'global' \| 'default'` |
| `describeSources(projectId)` | 给 UI 用的来源徽标数据 |

改造点：

| 位置 | 改动 |
| --- | --- |
| `services/aiModels.ts` | 补列读写（enabled / is_default / kind / last_checked_*）；新增 `setDefaultModel(id)`；`resolveModel()` 行为不变（只管全局层） |
| `services/settings/prompts.ts` | `renderPrompt(key, vars, projectId?)`、`getPromptDetail(key, projectId?)`、`savePrompt(…, projectId?)`、`resetPrompt` 全部增加可选 `projectId`；传了走项目文件，不传保持全局行为 |
| `services/agents/prompts.ts` | `buildChatPrompt(...)` 增加 `projectId`，透传给 `renderPrompt` |
| `services/agents/chat.ts`、`runtime.ts` | 改为经 `resolveAgentConfig(projectId)` 取连接与参数，替换现在直接从 `aiModels` 取行的逻辑（实际还改了 `terminal/agent.ts`、`projectTasks.ts`） |
| `services/agents/contextCompress.ts` | 不改：入参是已合并的 model dict，`resolveContextWindowDetail` / `resolveBudget` 自然生效 |
| `services/agents/commandPolicy.ts` | `getCommandPolicy(projectId?)`、`checkCommandPolicy(command, { projectId })`；合并规则见 §3.4 |
| 调用点穿透 | `agents/tools.ts`（`run_command` 校验两处）、`terminal/agent.ts`、`agents/chat.ts` 传 `projectId` |
| 新增 `services/agents/fileGuard.ts` | `checkFileWrite(projectId, relativePath)`，glob 转换复用 `toolsWorkspace.ts: globToRegExp()`；接入 `write_file` / `apply_patch` / `delete_file` |

## 5. 界面

> **现状更新（通用设置面板改造后）**：下文 5.1 / 5.3 描述的 `SettingsPanels.vue`、`SettingsView.vue`、
> `AiChatSettingsDialog.vue`、`ProjectSettingsDialog.vue` 均已退役删除。设置入口现在收敛成**一个**面板：
> `App.vue` 里唯一的 `components/settings/SettingsShell.vue`（左树 + 搜索 + 作用域 tab），
> 状态在 `stores/settingsPanel.ts`，页面清单在 `components/settings/registry.ts`，
> 字段 schema 在 `components/settings/fields.ts`。所有入口只调 `useSettingsPanelStore().open(pageId, opts)`。
> 详见 `md-docs/dev/通用设置面板改造规划.md` 的「2.1 实施进度」。

### 5.1 共用组件 `components/settings/SettingsPanels.vue`（已退役）

```
props: { scope: 'global' | 'project', projectId?: string }
tabs:  连接与密钥 | 模型参数 | 系统提示词 | 规则 | 安全策略
```

> 注：实现时比文档的四个板块多保留了一个「规则」tab——规则本来就已经是「全局 data/rules + 项目 .monthdev/rules」双层模型，且两个入口今天都有这个 tab，直接拿掉会造成功能回退。

- `scope="global"`：副标题「全局设置 · 对所有项目生效」；字段无徽标；保存写 SQLite。
- `scope="project"`：副标题「仅对当前项目 <项目名> 生效」；字段带来源徽标 + `↺ 恢复继承`；底部「清空本项目全部覆盖」；顶部一行说明「此页保存在 `.monthdev/agent.json`（可随仓库共享），api_key 保存在 `.monthdev/agent.local.json`（已 gitignore）」。

### 5.2 四个板块（两端共用）

| 板块 | 字段 |
| --- | --- |
| 连接与密钥 | provider 名称、base_url、model、api_key（密码框，留空不改，只回 `has_api_key`）、启用/停用、设为默认、连通性测试。项目态下先选「基底连接」（来自全局连接池）再覆盖字段 |
| 模型参数 | `context_window`（附 `context_window_source` 提示：显式配置 / 按模型族推断 / 服务端默认）、`compact_ratio`、`compact_tokens`、`temperature`、`top_p`、`max_tokens`、`thinking`、`reasoning_effort` |
| 系统提示词 | `chat` / `terminal` 两个模板，带占位符说明与 `PROMPT_DEFINITIONS` 默认内容、预览渲染（`{{modeAbility}}` 等）。全局态有版本历史与回退（现有 `prompt_versions`）；项目态历史交给 git（不额外做文件级版本） |
| 安全策略 | 命令白名单 / 黑名单 + `inherit_blacklist` 开关 + `HARD_BLACKLIST` 只读展示 + 「试一条命令」校验（`/check`）；文件写入 `deny` / `allow` glob 编辑，附常用模板（`.env`、`data/**`、`node_modules/**`、`**/*.pem`） |

### 5.3 两个外壳（均已退役，现在只剩 App.vue 里的 `SettingsShell.vue`）

- `MonthDev/src/views/SettingsView.vue`（`/settings` 页面）：渲染 `<SettingsPanels scope="global" />`
- `MonthDev/src/components/aichat/AiChatSettingsDialog.vue`（Workbench 弹窗，标题「July 设置」）：渲染 `<SettingsPanels scope="project" :project-id="currentProjectId" />`

现有 `SettingsModelParamsSection.vue`、`SettingsPromptSection.vue`、`SettingsCommandPolicySection.vue` 改造为 `scope` 感知（内部按 `scope` 决定调用哪组 API）；规则板块 `SettingsRulesSection.vue` 保持现状（规则本来就是"全局 data/rules + 项目 .monthdev/rules"双层的，已经是这个模型）。

## 6. 接口

全局（`scope="global"`，写 SQLite）：

```
GET    /ai/models                       列表（只回 has_api_key，永不回明文）
POST   /ai/models                       新建连接
PUT    /ai/models/:id                   更新（api_key 留空表示不改）
DELETE /ai/models/:id
POST   /ai/models/test                  连通性 + 模型可用性测试
POST   /ai/models/:id/default           设为全局默认连接
PUT    /ai/models/:id/enabled           启用 / 停用

GET    /settings/prompts                现状（全局默认层）
GET    /settings/prompts/:key
PUT    /settings/prompts/:key
DELETE /settings/prompts/:key           恢复为内置默认
GET    /settings/prompts/:key/history
POST   /settings/prompts/:key/rollback

GET    /settings/command-policy         现状（全局默认层）
PUT    /settings/command-policy
POST   /settings/command-policy/check

GET    /settings/file-guard             新增：全局默认文件写入保护
PUT    /settings/file-guard
```

项目（`scope="project"`，写 `.monthdev/`）：

```
GET    /projects/:projectId/agent-config        生效配置（合并结果）+ 每个字段的 source + 原始项目覆盖
PUT    /projects/:projectId/agent-config        保存项目覆盖（只回传被覆盖字段；null 表示显式清空）
DELETE /projects/:projectId/agent-config        清空本项目全部覆盖（回到纯继承）
PUT    /projects/:projectId/agent-config/secret 设置 / 清除项目级 api_key（body: { connection_id, api_key, clear }）
POST   /projects/:projectId/agent-config/check  在当前项目策略下试一条命令（命令 / 文件路径）
```

约定：

- `GET /projects/:projectId/agent-config` 返回形如
  `{ effective: {...}, overrides: {...}, sources: { "connection.model": "project", "connection.base_url": "global", ... }, secrets: { "conn_k3f9": { has_api_key: true } }, warnings: [] }`
- 前后端分离语义：`effective` 只读，写入只接受 `overrides`（缺键 = 删除覆盖 = 回到继承）。
- 现有 `/settings/*`、`/ai/models*` 路径**全部保留**，只是语义明确为"全局层"，不新增别名。

## 7. 迁移与兼容

1. `bootstrap.ts` 幂等迁移：`ai_models` 补列（`enabled` 默认 1、`is_default` 默认 0、`kind` 默认 `openai`、`last_checked_at` / `last_check_error` 默认空）；表内已有 ≥1 行且无 `is_default=1` 时，把最早创建的一条置为默认。
2. **不做任何全局→项目的迁移**：老项目没有 `.monthdev/agent.json` 就是纯继承，行为与今天完全一致；文件只在用户第一次在弹窗里改动时创建。
3. 现有 `app_settings.prompt.*` / `terminal.command_policy` 原样保留，继续当全局默认层。
4. 现有会话 `ai_chat_sessions.model_id` 仍指向 `ai_models` 行 id，无破坏。
5. 新增全局 `app_settings['fs.write_guard']`，默认空（只用内置 `isSensitive()`）。
6. `agents` 注册表本阶段不动（见 §9 决策 1）。

## 8. 安全与审计

- **api_key 只落两处**：全局在 SQLite（fernet 加密），项目在 `agent.local.json`（明文但被 `.gitignore` 排除）。接口永远只回 `has_api_key` 与来源，不回明文；留空表示不修改。
- **自动 gitignore**：后端首次写 `agent.local.json` 时创建/维护 `.monthdev/.gitignore`（内容 `agent.local.json`）；若发现该文件已被 git 跟踪（`git ls-files` 命中），响应带 `warnings: ['agent.local.json 已被 git 跟踪，请执行 git rm --cached .monthdev/agent.local.json']`，前端显著提示。
- **敏感值检测**：保存 `agent.json` 时扫描形如 API key 的字符串（`sk-…`、长随机串）→ 拒绝并提示"请填到 api_key 字段，而不是写进 agent.json"。
- **只能收紧不能放宽**：`HARD_BLACKLIST` 与内置 `isSensitive()` 是最终下限；项目 `file_guard.allow` 只能对项目/全局 `deny` 反悔，动不了内置敏感规则。
- **失败即回退**：项目文件校验不通过 → 忽略整份项目层 + warning，继续用全局配置，不阻断对话。
- **已知缺口（v1 不解决）**：当前无鉴权与角色体系，无法按"项目 owner"限制谁能改全局层/项目层；只在文件与 SQLite 里记录 `updated_at`。

## 9. 决策记录（v0.3 定稿）

四个待定问题已按推荐方案定下：

| # | 问题 | 决策 | 对设计的影响 |
| --- | --- | --- | --- |
| 1 | Agent 注册表是否项目化 | **v1 保持全局模板**，不做项目级 Agent | `agents` 表 v1 只读不改；`agent.json` **预留 `agents: { <id>: { model } }` 键**，v1 解析器识别但不生效（写了只记 warning），保证后续加字段不破坏旧文件 |
| 2 | 项目层是否需要多个连接 | **v1 单套生效配置**：一个基底连接 + 字段覆盖 | 不引入连接数组与场景选择；`agent.json.connection_id` 保持单值 |
| 3 | `connection_id` 跨机器共享 | **加 `connection_alias`（provider 名称）兜底匹配** | 已在 §3.3 增加该键、§3.4 增加解析步骤；按名称命中时响应带 warning，提示"按 provider 名称匹配到连接，请确认是否正确" |
| 4 | 字段是否需要"锁定"（管理员禁止项目覆盖） | **v1 不做** | 项目层可覆盖任何字段；待引入鉴权与角色体系后再评估 |

后续版本候选（不在本轮范围）：项目级 Agent 覆盖生效、多连接 + 场景选择、字段锁定。

## 10. 分阶段实施

### 阶段 1：共用外壳 + 全局层收口

- 新增 `SettingsPanels.vue`（`scope` prop + 四个 tab），`SettingsView.vue` 与 `AiChatSettingsDialog.vue` 都改用它，此时都传 `scope="global"`——行为与现状等价，先把重复入口收敛成一套
- `ai_models` 补列（enabled / is_default / kind / last_checked_*）+ `POST /ai/models/:id/default` + `PUT /ai/models/:id/enabled`
- 新增全局 `/settings/file-guard`（只做全局默认，暂不接入写入工具）

验收：两个入口是同一套 UI，在任何一处改全局配置，另一处刷新后一致；启停连接后模型选择器随之变化；`self_check` 全绿。

### 阶段 2：项目层落 `.monthdev/`（连接 + 模型参数）

- 新增 `services/agentConfig.ts`（读 / 写 / 合并 / 来源标注 / 容错）+ `.monthdev/.gitignore` 自动维护 + 敏感值检测
- `routes/projectAgentConfig.ts`：`GET / PUT / DELETE /projects/:projectId/agent-config`、`PUT .../secret`
- 弹窗切 `scope="project"`；字段级来源徽标 + `↺ 恢复继承` + 「清空全部覆盖」
- `agents/chat.ts`、`runtime.ts` 改为经 `resolveAgentConfig(projectId)` 取连接与参数（含会话级 model 优先级）
- 连接解析实现完整兜底链：`connection_id` → `connection_alias`（按 `ai_models.name` 匹配，命中带 warning）→ 全局默认 → 最早启用连接

验收：在弹窗里改 `context_window` / `api_key` 只影响当前项目，`/settings` 页面看到的全局值不变；A、B 两个项目互不影响；`agent.local.json` 不进 git，`agent.json` 可 `git diff`；项目文件损坏时回退全局且对话不中断；把 `agent.json` 拷到另一台机器的项目里（全局无该 `connection_id`）时能按 provider 名称匹配到连接并给出 warning。

### 阶段 3：提示词与安全策略项目化

- `prompts.ts` 全函数加可选 `projectId`；`buildChatPrompt` 透传；项目态提示词编辑（历史交给 git）
- `commandPolicy.ts` 支持项目层合并；`tools.ts` / `terminal/agent.ts` 调用点穿透 `projectId`
- 新增 `services/agents/fileGuard.ts`，接入 `write_file` / `apply_patch` / `delete_file`
- `/settings` 与弹窗的「系统提示词」「安全策略」两端都可用

验收：A 项目放行的白名单命令在 B 项目仍需审批；A 项目禁止写入 `.env` 时被直接拒绝且 tool 错误里带理由；`HARD_BLACKLIST` 不可被任何一层配置放行；两个项目可各存不同的 chat 提示词互不影响。

## 11. 预估改动文件

**后端**：`db/bootstrap.ts`、`db/schema.ts`、`services/aiModels.ts`、新增 `services/agentConfig.ts`、`services/settings/prompts.ts`、`services/agents/prompts.ts`、`services/agents/commandPolicy.ts`、新增 `services/agents/fileGuard.ts`、`services/agents/chat.ts`、`services/agents/runtime.ts`、`services/agents/tools.ts`、`services/terminal/agent.ts`、`routes/settings.ts`、`routes/aiChat.ts`、新增 `routes/projectAgentConfig.ts`。

**前端**：新增 `components/settings/SettingsPanels.vue`、改造 `SettingsModelParamsSection.vue` / `SettingsPromptSection.vue` / `SettingsCommandPolicySection.vue`、`components/aichat/AiChatSettingsDialog.vue`、`components/aichat/AiModelDialog.vue`、`views/SettingsView.vue`、`api/settings.ts`、`api/aiChat.ts`、`stores/aiChat.ts`。

## 12. 实施进度

| 阶段 | 状态 | 备注 |
| --- | --- | --- |
| 阶段 1：共用外壳 + 全局层收口 | 已完成 | `SettingsPanels.vue` 已收敛两个入口；`ai_models` 已补列且现有连接自动成默认；`/settings/file-guard` 已上线 |
| 阶段 2：项目层落 `.monthdev/` | 已完成 | 见下方实施记录 |
| 阶段 3：提示词与安全策略项目化 | 已完成 | 见下方实施记录 |
| 后续调整：移除 `/settings` 页面 | 已完成 | 设置页已删除（导航项 / 路由 / `views/SettingsView.vue`）；治理配置统一从对话面板的 Agent 设置弹窗进入（`AiChatSettingsDialog`，无项目时退回 `scope="global"`），后端 `/settings/*` 接口不变 |

### 阶段 2 实施记录

落地文件：新增 `Backend/src/services/agentConfig.ts`、`Backend/src/routes/projectAgentConfig.ts`、`MonthDev/src/components/settings/SettingsProjectOverrides.vue`；修改 `agentConfig` 接入点、`agentConfig` 路由注册。

与设计稿的差异（已按实现为准）：

1. **调用点比原计划多**：除 `agents/chat.ts`（`runChat` / `compactSession` / `startTurn` / `assertModelReady`）与 `agents/runtime.ts` 外，还改了 `terminal/agent.ts`（终端 AI）与 `projectTasks.ts`（任务拆分），统一走 `resolveAgentConfig(projectId, { modelId })`；`chatSessions.getSessionContext()` 新增返回 `projectId` 供压缩时解析。
2. **容错粒度**：整份忽略仅用于 JSON 解析失败 / 结构不是对象；`connection` 内部单个字段非法时只丢该字段并记 warning，不丢整份项目配置。
3. **`connection_alias` 自动写入**：前端选择基底连接时自动把连接名写进 `connection_alias`。
4. **显式清空**：覆盖字段留空（UI 上不填）即写入 `null`，表示"本项目不用这个字段"；点「恢复继承」则是从文件里删除该键。
5. **项目态尚未接入的 tab**：“系统提示词”与“安全策略”在项目作用域下当前只显示提示文案，阶段 3 接入；“规则”已可直接管理当前项目规则。

### 阶段 3 实施记录

落地文件：新增 `Backend/src/routes/projectGovernance.ts`；修改 `services/agentConfig.ts`（新增提示词 / 命令策略 / 文件保护三段的读写与清空）、`services/settings/prompts.ts`（全函数可选 `projectId`）、`services/agents/prompts.ts`、`services/agents/commandPolicy.ts`、`services/agents/fileGuard.ts`（重写）、`services/agents/tools.ts`、`services/terminal/agent.ts`、`services/agents/chat.ts`、`routes/settings.ts`、`app.ts`；前端 `api/settings.ts`、`SettingsPromptSection.vue`、`SettingsCommandPolicySection.vue`、`SettingsFileGuardSection.vue`、`SettingsPanels.vue`。

与设计稿的差异（已按实现为准）：

1. **接口路径按功能拆到 `/projects/:projectId/*`**：提示词 `/prompts`、`/prompts/:key`、`.../history`，命令策略 `/command-policy`、`/command-policy/check`，文件保护 `/file-guard`；未使用阶段 2 预留的 `/agent-config/check`（校验各自走领域自己的路由）。
2. **项目提示词无版本历史**：`GET /projects/:projectId/prompts/:key/history` 恒返回空数组——项目态历史交给 Git（与 §5.2 一致），全局态才写 `prompt_versions`。
3. **`HARD_BLACKLIST` 在合并后依然前置**：项目即便把 `rm -rf /` 写进白名单，`checkCommandPolicy` 仍返回 `decision=deny, scope=hard`。
4. **文件保护已真实生效**：`tools.ts` 新增 `assertFileWritable()`，在 `write_file` / `apply_patch` / `delete_file` 三处、且在 `isSensitive()` 之后调用；命中即抛 `ToolError`（不走审批，错误里带理由与调整指引），`ctx.project_id` 全程透传。
5. **`checkFileWrite` 的层序**：项目 `deny` → 全局 `deny`，命中后先看 `allow`（项目 ∪ 全局）能否反悔，再决定是否拒绝；`allow` 只能反悔可配置的 glob 层，动不了内置 `isSensitive()`。
6. **glob 是标准语义**：`deny: ['.env']` 只匹配项目根目录的 `.env`，**不含** `config/.env`；要覆盖任意层级需写 `**/.env`。

### 验收实测结论（阶段 3，运行中实例 8100）

| 项 | 结果 |
| --- | --- |
| `GET /projects/monthdev-self/prompts` | `source=default`、`is_custom=false`（两个 key 均如此） |
| `GET /projects/monthdev-self/command-policy` | 返回 `whitelist` / `blacklist` / `hard_blacklist` / `inherit_blacklist` / `global` / `project{is_custom}` |
| `GET /projects/monthdev-self/file-guard` | 返回 `deny` / `allow` / `global` / `project{is_custom}` |
| 项目提示词 PUT / DELETE（临时项目 A） | PUT 后 `source=project`、`is_custom=true`，中文 UTF-8 正常回显；删除后回到 `source=default`，`agent.json` 随之删除；B 项目与全局均不受影响 |
| 命令策略 PUT / check / DELETE | A 白名单 `npm run build` → `decision=allow, scope=whitelist`；A 黑名单 `curl *` → `decision=deny, scope=blacklist`；DELETE 后 `is_custom=false`、同一条命令回到 `decision=default` |
| **验收一：A 放行在 B 仍需审批** | A `allow` / B `decision=default, scope=''`；B 的 `effective.blacklist` 为空 |
| **验收二：A 禁止写入 .env 直接拒绝** | `checkFileWrite`：`.env` → `denied=true, scope=project`；`data/x.json` → `denied=true`；`data/samples/ok.json` → `denied=false, allowed_by=data/samples/**`；`certs/key.pem` → `denied=true`；`src/app.ts` → 放行；B 项目同名路径均 `denied=false` |
| HARD_BLACKLIST 不可放行 | 把 `rm -rf /` 写进 A 白名单后，校验仍 `decision=deny, scope=hard` |
| 清理 | 两个临时项目 `DELETE ?delete_files=true` 后目录已不存在；`monthdev-self` 仍为 `source=default`、两个 `is_custom=false` |

