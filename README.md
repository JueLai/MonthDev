# 月台 MonthDev

**中文** | [English](md-docs/README.en.md)

![MonthDev 工作台界面](md-docs/images/readme-hero.png)

> 开源 · 本地优先的 AI 开发工作台（本地 AI IDE）——把代码、终端、Git、接口测试和 AI Coding Agent 收进同一个界面

月台（MonthDev）是一个**开源、本地优先的 AI 开发工作台**，也可以理解为一个跑在浏览器里的**本地 AI IDE**：它把 Web 服务开发中真正常用的工具收进同一个界面——代码编辑、终端、Git、接口测试、文档，以及贯穿各处的 AI 助手与 AI Coding Agent。所有数据保存在本机 SQLite，不依赖任何云服务，也没有账号和托管。

它的 AI 不是外挂插件：代码页、文档页、终端都内置常驻 AI 助手，并配有可自定义的「月份」Agent 体系与子代理（chat / plan / dev / test / review / ops）——能读写代码、执行命令、维护任务清单、联网查资料，甚至**自举地开发 MonthDev 自己**。模型侧默认适配 DeepSeek，接口走 OpenAI 兼容协议，任何兼容服务都能接。

它不是又一个要和 VS Code 拼编辑器内核的 IDE，而是一个**为个人与小团队打造的本地研发交付台**——减少工具切换、让 AI 贯穿各个环节，同时保持代码简单、协议清晰，方便任何人 fork 后改成自己的样子。

[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Node](https://img.shields.io/badge/Node.js-20%2B-brightgreen)
![Vue](https://img.shields.io/badge/Vue-3-42b883)
![Fastify](https://img.shields.io/badge/Fastify-5-000000)
![AI](https://img.shields.io/badge/AI-OpenAI%20compatible-412991)
![Local First](https://img.shields.io/badge/local--first-no%20account%2C%20no%20cloud-4caf50)

## 为什么是 MonthDev

- **一站式**：写完代码要开终端、提 Git、调接口、查文档——在月台里这些都是同一个项目下的相邻面板，共享同一份项目上下文。
- **有特色的控制面板**：进入项目先看到全局概览——项目信息、常用脚本、代码规模、终端列表，以及可交给 AI 拆解的「决策」清单，项目当前是什么状态一目了然。
- **AI 是原生模块，不是外挂插件**：代码页、文档、终端都内置 AI 助手；内置「月份」Agent 体系与子代理，Agent 支持工具注入、提示词调试、运行记录、步骤与摘要、用量统计、重试与分叉，可联网搜索（`web_search` / `web_fetch`）。默认适配 DeepSeek，接口走 OpenAI 兼容格式，方便扩展其他模型。
- **有治理，不只是放权**：命令黑白名单（含不可放行的硬黑名单）、文件写入保护、读写与命令权限、审批模式（逐步确认 / 自动审批）与全局 + 项目两级规则，可以按 Agent 或按项目收紧。
- **本地安全，数据自有**：后端与前端都跑在本机，数据全部落在本地 SQLite；SSH 等连接凭据加密保存，不上传、不托管、不经过第三方云。
- **简单可魔改**：MIT 协议，Vue 3 + Fastify + SQLite 的组合没有重型抽象，前后端分离、模块按业务划分，适合直接阅读、修改和二次开发。
- **可以自举开发**：首次启动自动内置「MonthDev」自身项目，配好模型后就能在月台里开发月台自己；后端改动在隔离的影子实例中完成构建与接口冒烟，不打断当前对话。

## 与其他工具的关系

一句话定位对照，方便判断 MonthDev 是否适合你：

| | VS Code + 插件 | Cursor 等 AI IDE | 命令行 AI Agent | 月台 MonthDev |
| --- | --- | --- | --- | --- |
| 形态 | 桌面编辑器 + 扩展市场 | 桌面 AI IDE | 终端里的 Agent | 本地 Web 工作台（浏览器访问） |
| 编辑器 | VS Code 完整语言服务 | VS Code 内核 | 无编辑器 | Monaco：浏览、查看、轻量修改与 AI 协作 |
| 工具面 | 靠插件逐个安装配置 | 以编码为中心 | 以编码与命令为中心 | 代码、终端、Git、接口测试、文档原生集成，共享同一份项目上下文 |
| 数据与账号 | 视插件而定 | 多数需要账号登录，部分能力在云端 | 本地 | 全部落在本机 SQLite，无账号、无托管 |
| 二次开发 | 写插件 | 闭源 | 多为开源 CLI | MIT，Vue 3 + Fastify + SQLite，前后端分模块，易读易改 |

## 当前定位与边界

我们把一件事先做扎实：**面向 Web 系列服务开发的本地一站式工作台**。

- 功能本身是通用的（文件、终端、Git、接口测试并不绑定语言），但目前的体验和默认配置优先服务 Web 后端 / 全栈项目。
- AI 能力当前默认适配 **DeepSeek**（`https://api.deepseek.com/v1`），底层是 OpenAI 兼容协议；其他模型、桌面壳、插件体系等都留给社区按需扩展。
- 编辑器使用 Monaco，强项是浏览、查看、轻量修改与 AI 协作，不追求替代 VS Code 的完整语言服务与调试生态。

如果你认同「工具整合 + 本地数据主权 + 可观测的 AI 协作」这个方向，欢迎直接 fork 改成你自己的版本，也欢迎把通用改进提回上游。

## 功能特性

- **代码工作台**：文件树、Monaco 编辑器、Markdown 预览、图片预览、多标签页与差异对比
- **控制面板**：项目信息、常用脚本、项目规模统计、终端列表、决策清单（支持 AI 拆解并能直接执行）
- **终端**：本地终端、SSH 远程终端、文件浏览，以及内置的非侵入式 CLI Agent（在当前终端直接执行命令并读取输出，可切手动确认）
- **文档**：在项目里直接分「项目文档 / 用户文档」两块，项目文档放在 `md-docs/` 分类目录，用户文档是本地文档库（可配远程仓库同步），Markdown 预览与文档 AI（四月）并排
- **版本管理**：代码页顶栏的 Git 图标弹出，Git 状态、分支、提交、推送、历史与补丁查看
- **数据库**：连接全局共享（不按项目隔离），侧栏按「连接 → 数据库 → 数据表」三级下钻
- **接口测试**：HTTP 请求、变量与密钥、断言、SSE / WebSocket、运行报告与历史记录
- **Agent 管理**：自定义 Agent、工具注入、提示词调试、运行记录、步骤与摘要
- **AI 对话**：默认对接 DeepSeek，支持会话历史、上下文压缩、图片输入、模型高级参数、用量统计与分叉重试；Agent 支持只读工具并行、多步骤任务清单（`todo_write`）、错误优先的命令输出摘要与 `apply_patch` 失败诊断
- **多 Agent 与技能**：内置「月份」Agent 体系（一月～十二月槽位，已定义：三月终端、四月文档、五月代码管理、六月数据、七月 Coding，其余为占位槽位可在界面配置）与 chat / plan / dev / test / review / ops 子代理；技能放在 `Backend/skills/*.md`（内置）或 `<project>/.monthdev/skills/*.md`（项目），可注入提示词并限制工具集
- **项目级配置覆盖**：全局默认 + 项目覆盖两层作用域；项目覆盖写在 `.monthdev/agent.json`（可随仓库共享），API Key 单独放在已 gitignore 的 `.monthdev/agent.local.json`，每个字段可继承全局或单独覆盖
- **治理与安全**：命令黑白名单（内置硬黑名单不可通过配置放行）、文件写入保护（glob deny / allow）、Agent 读写与命令权限、审批模式（逐步确认 / 自动审批）、全局与项目两级规则（rules）
- **联网搜索**：`web_search` / `web_fetch`（Bing + 360 网页结果融合，无需 API Key），Agent 可查项目外资料
- **自举开发**：内置自身项目、`self_check` 隔离自检（typecheck / 隔离构建 / 影子实例冒烟 / 前端构建）、自举监督重启（`start-self.bat` + 顶栏「重启后端」）；详见 [自举开发指南](md-docs/dev/MonthDev自举开发指南.md)

## 特色介绍

下面按功能逐个介绍月台里真正每天都会用到的东西。

### 导航页：搜索、快捷方式与壁纸

![导航页](md-docs/images/导航页.jpg)

打开月台的第一屏是一个干净的浏览器起始页：搜索框可切换 Bing / 百度 / Google，常用站点和项目可以钉成快捷方式，拖拽就能排序、建文件夹分组。壁纸支持外链和本地原图（4K 也不压缩），可调遮罩与模糊；默认带一张内置壁纸，随时能一键恢复默认。这些都只存在本机浏览器里，不经过后端。

### 自举开发：在月台里开发月台自己

![自举开发](md-docs/images/自举开发展示.jpg)

月台内置了自己的项目：打开它就能用 AI 修改月台源码。前端改动由 Vite 热更新即时生效，后端改动走 `self_check` 隔离自检（typecheck / 隔离构建 / 影子实例冒烟 / 前端构建），通过后由自举监督模式重启应用，全程不打断当前对话。详见 [自举开发指南](md-docs/dev/MonthDev自举开发指南.md)。

### 终端：本地 / SSH 与终端内 AI

![终端](md-docs/images/终端页展示.jpg)

同一个页面里既开本地终端，也连 SSH 远程主机，会话列表常驻、可随时接管。终端面板右侧自带 AI 助手：它能看到当前终端的输出，帮你解释报错、拼命令、排查环境问题，不用来回复制粘贴。

它是一个**非侵入式的 CLI Agent**：不用装任何 CLI 工具，也不用另开一个专属终端——AI 直接在你正在用的这个真实终端里执行命令、读回输出再继续推理，你随时可以接着手动输入。默认「自动执行」，也可切到「手动确认」——AI 只给出待执行命令，点一下运行才会写入终端；命令同样受项目命令策略（黑名单 / 白名单）约束，SSH 会话下还能帮你浏览远程目录。

### 版本管理：状态、分支、提交与历史

![内置 Git](md-docs/images/内置Git展示.jpg)

不离开月台就能完成日常 Git 操作：代码页顶栏的 Git 图标（带未提交变更数角标）打开版本管理弹窗，查看改动、暂存、写提交信息、切换与新建分支、提交、推送，提交历史带分支图与补丁详情，历史列表滑到底自动加载下一页。AI 助手还能根据改动生成提交信息。对自举项目同样适用，提交后由你确认合并。

### 接口测试：请求、变量、断言与报告

![接口测试](md-docs/images/测试页面展示.jpg)

HTTP 调试、变量与密钥管理、断言校验、SSE 与 WebSocket 会话、运行报告和历史记录都在一个工作区里，集合可以按项目保存复用。调试过程中的请求和响应能直接交给 AI 分析。

### 文档：项目文档与用户文档

![文档](md-docs/images/文档功能展示.jpg)

在项目工作台的「文档」标签里，目录树分「项目文档」与「用户文档」两块：项目文档的目录是 `md-docs/`（旧项目里已有的 `docs/` 会在树里给一个一键迁移入口，不自动改你的文件），按分类管理；用户文档是存在本地的文档库，不随项目切换，可在块标题右侧配置远程仓库同步。Markdown 支持目录锚点、Mermaid 图表与相对路径图片，左侧树、中间预览、右侧文档 AI（四月）三栏并排；文档里的相对链接在应用内直接跳转，README 也能就地渲染出来。文档 AI 默认只能读写项目文档，在用户文档块标题右侧的盾牌开关里打开「允许四月访问用户文档」后，才能读写用户文档库（`user-docs/…`）。

## 技术栈

| 层  | 技术                                                          |
| -- | ----------------------------------------------------------- |
| 前端 | Vue 3、TypeScript、Vite、Pinia、Monaco Editor、xterm.js、Vue Flow |
| 后端 | Node.js、TypeScript、Fastify、Drizzle ORM、better-sqlite3、tsx   |
| 存储 | SQLite（本地文件，零外部依赖）                                          |

## 快速开始

环境要求：Node.js 20+（推荐 24），npm，Git。

```bash
git clone https://github.com/JueLai/MonthDev.git
cd MonthDev

# 安装依赖
cd Backend && npm install
cd ../MonthDev && npm install
```

配置环境变量（可选）：在仓库根目录复制 `.env.example` 为 `.env`，按需填写。全部留空也可以启动并使用默认值；接入 AI 能力时配置 DeepSeek 的 Key 即可：

```bash
AGENT_BASE_URL=https://api.deepseek.com/v1
AGENT_API_KEY=你的 DeepSeek API Key
AGENT_MODEL=deepseek-chat
```

> `.env`、本地数据目录 `data/`、项目工作区 `WorkSpace/` 已在 `.gitignore` 中忽略，不要提交到仓库。

启动方式二选一：

- Windows 下直接双击 `start.bat`，会分别打开前后端窗口；
- 或手动分别启动：

```bash
# 后端（开发模式，修改源码自动重启）
cd Backend
npm run dev

# 前端（Vite，/api 代理到 8100）
cd ../MonthDev
npm run dev
```

访问地址：

- 前端：<http://localhost:5173>
- 后端：<http://127.0.0.1:8100>

### 常用脚本

| 位置       | 命令                  | 说明                           |
| -------- | ------------------- | ---------------------------- |
| Backend  | `npm run dev`       | 开发模式（tsx watch 热更新）          |
| Backend  | `npm run build`     | 编译 TypeScript 到 `dist/`      |
| Backend  | `npm run serve`     | 编译后以 `node dist/index.js` 启动 |
| Backend  | `npm run typecheck` | 类型检查                         |
| MonthDev | `npm run dev`       | Vite 开发服务器                   |
| MonthDev | `npm run build`     | 类型检查并构建生产包                   |

## 自举开发（用 MonthDev 开发 MonthDev）

> 完整说明（自检步骤、重启排队与自动续接、排查清单）见 [MonthDev 自举开发指南](md-docs/dev/MonthDev自举开发指南.md)。

克隆仓库后首次启动，项目列表会自动出现一个内置的 **MonthDev** 项目（来源为「内置自身项目」，使用 MonthDev 自己的 Logo，不可改名/删除），它直接指向当前仓库，不需要复制或导入。

**开发流程**

- 配置好 AI 模型 API Key 后，在 MonthDev 项目里打开代码页右侧 AI 助手（Agent 模式）即可修改自身源码；编辑器当前打开的文件路径会自动带给 AI。
- AI 会进入「自举开发模式」：前端改动由 Vite 热更新即时生效；后端改动通过 `self_check` 工具验证——依次执行后端 typecheck、隔离构建到 `Backend/.selfcheck-dist`、用临时数据目录与随机端口启动改后的后端并冒烟 `/api/health`、`/api/projects`、`/api/agents`，最后构建前端。整个过程不重启主实例，不会中断对话。
- 推荐用 `start-self.bat` 启动自举开发模式：后端以构建产物运行并由 `scripts/self-dev.mjs` 监督，禁用 watch，不会因 AI 改代码而中断；自检通过后点击项目顶部「重启后端」即可重新检查、构建并应用后端改动（页面会自动刷新）。普通 `start.bat` 仍可用于日常开发，但在其中修改后端源码会触发 watch 重启并中断当前 AI 对话。
- 决策任务卡式 Agent 在自举项目中也会把自动验收升级为上述 `self_check` 流程；自举项目运行在独立 Git worktree 中，提交后由你确认合并。

**AI 工具与提示词增强**

- 错误优先输出：命令与自检输出先提取错误行摘要再附输出末尾，长输出自动截断，失败时优先看到可修复信息。
- 失败诊断：`apply_patch` 未匹配时给出附近位置与真实片段，出现多次时列出行号，仅换行符风格不同时自动归一化后匹配。
- 只读并行：`list_files` / `read_file` / `search_code` / `git_status` / `git_diff` 在同一回合可并行执行。
- 任务清单：多步骤任务使用 `todo_write` 维护待办 / 进行中 / 已完成清单，工具卡片直接展示进度。
- 提示词规范：失败后先重读再重试、同一处连续失败两次换方案；区分可重试错误与策略禁止/用户拒绝；回答先给结论与改动摘要，再列验证结果。

**已知边界**

- 「重启后端」或普通 watch 模式触发的重启会断开进行中的 SSE 流；历史消息已落库不受影响，进行中的回复会被标记为已中断。自举 `restart_backend` 会把本轮参数与续接消息落库，重启完成后在同一会话自动续接；`start.bat` 的 watch 重启不续接。

## 目录结构

```
.
├── Backend/            # Node.js 后端（Fastify + SQLite）
│   └── src/
│       ├── routes/     # HTTP 路由，按业务模块拆分
│       ├── services/   # 业务模块（Git、终端、接口测试、Agent、自举校验等）
│       ├── lib/        # 通用能力（生命周期钩子、输出摘要、路径与 Git 等）
│       └── db/         # SQLite 连接、表结构与初始化
├── MonthDev/           # Vue 3 前端
│   └── src/
│       ├── components/ # 页面组件，按功能域分目录
│       ├── views/      # 页面视图与工作区布局
│       ├── stores/     # Pinia 状态
│       └── api/        # 后端接口封装
├── md-docs/            # 仓库自己的文档（设计 / 开发规划 / 截图）
├── scripts/            # 自举监督脚本（self-dev.mjs）
├── .env.example        # 环境变量示例
├── start.bat           # Windows 一键启动前后端（开发模式）
└── start-self.bat      # Windows 一键启动自举开发模式（后端 dist + 可重启）
```

## 配置说明

常用环境变量见 [.env.example](.env.example)，主要配置项：

- `DATA_DIR`：数据目录，相对路径以仓库根目录为基准；留空则使用系统用户数据目录
- `PORT` / `HOST`：后端监听地址，默认 `127.0.0.1:8100`
- `DATABASE_URL`：后端仅支持本地 SQLite（数据文件固定为 `DATA_DIR/monthdev.db`），不再支持 PostgreSQL 等外部数据库；从旧版迁移时请留空或注释掉该变量
- `CREDENTIAL_KEY`：用于加密保存 SSH 等连接凭据的 Fernet Key，建议自定义
- `AGENT_BASE_URL` / `AGENT_API_KEY` / `AGENT_MODEL`：AI 接口配置，默认指向 DeepSeek
- `WORKSPACE_ROOT`：项目工作区根目录，默认仓库下的 `WorkSpace/`

## 参与贡献与二次开发

月台目前由个人维护，但架构刻意保持了低门槛：

- **后端按业务分模块**：一个能力通常对应 `Backend/src/services/<领域>/` + `Backend/src/routes/` 下的一组路由，不依赖外部中间件，SQLite 即开即用。
- **前端按领域分组件**：`MonthDev/src/components/<功能域>/` 与 `views/` 对应，接口统一封装在 `src/api/`，状态用 Pinia。
- **无重型框架约束**：没有微服务、没有消息队列、没有云 SDK，读懂一个模块就能动手改另一个。
- **用 MonthDev 开发 MonthDev**：仓库内置自身项目与自举校验流程，从本项目起后续开发也直接放在月台里完成，欢迎在自举模式下体验并提交改进。

**欢迎参与的方向**（包括但不限于）：

- 接入更多模型提供方与本地模型（当前默认适配 DeepSeek）
- 新的工作台面板：Redis、Docker、消息队列、部署发布、日志查看等
- 插件 / 扩展机制与主题系统，让魔改不必直接改源码
- 编辑器体验、交互细节与性能优化
- 文档完善、Bug 修复、测试补充

**贡献流程**：

1. Fork 仓库并基于主分支创建特性分支，例如 `feat/model-provider-x`、`fix/terminal-resize`；
2. 保持改动聚焦，提交信息说明「做了什么、为什么这么做」，涉及多块功能时拆成多次提交；
3. 提交前在对应目录运行 `npm run typecheck`（后端）或 `npm run build`（前端）确认通过；
4. 发起 Pull Request，描述改动内容与验证方式。

也欢迎直接 fork 后按自己的业务场景魔改——如果改动足够通用，欢迎回馈上游。

## English

English README: [md-docs/README.en.md](md-docs/README.en.md)

## 关键词与 GitHub Topics

仓库 Topics 建议：

`ai-ide` · `ai-coding-agent` · `local-first` · `developer-tools` · `web-ide` · `vue3` · `fastify` · `sqlite` · `monaco-editor` · `self-hosted` · `llm` · `openai-compatible`

## 交流群

- **QQ 群：1138805886** —— 使用问题、需求建议、二次开发与自举模式交流都可以在群里聊；Issue 与 PR 同样欢迎提在仓库上。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
