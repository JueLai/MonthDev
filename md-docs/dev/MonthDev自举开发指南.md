# MonthDev 自举开发指南

> 状态：与当前实现一致（`opensource` 分支）
> 范围：用 MonthDev 开发 MonthDev 自身——内置自身项目、隔离自检（`self_check`）、自举监督重启（`start-self.bat` + `restart_backend`）
> 相关代码：`scripts/self-dev.mjs`、`start-self.bat`、`Backend/src/routes/self.ts`、`Backend/src/services/selfRestart.ts`、`Backend/src/services/selfcheck.ts`、`Backend/src/services/projects.ts`、`Backend/src/index.ts`、`Backend/src/services/agents/{chat,prompts,toolDefs,tools,registry,runtime}.ts`、`MonthDev/src/utils/selfBackend.ts`、`MonthDev/src/views/WorkBenchView.vue`
> 相关文档：[README.md](../../README.md)「自举开发」章节

## 1. 什么是自举开发

**自举开发**指 MonthDev 把**自己**当成一个被开发的项目：在 MonthDev 里打开 MonthDev 源码仓库，用它的 AI 助手改源码，再让它自己验证并重启。

![自举开发界面](../images/自举开发展示.jpg)

之所以需要一整套机制，是因为「正在运行的程序 = 正在被修改的程序」，直接改会踩到三个坑：

| 问题 | 不做处理的后果 | 本项目的做法 |
| --- | --- | --- |
| 改后端源码要重新构建才能验证 | 靠当前进程自测等于自欺，靠 watch 重启会打断正在进行的 AI 对话 | `self_check`：隔离构建 + 影子实例冒烟，不碰主实例 |
| 重启会杀掉内存里的对话轮次 | 回答被截断、写到一半的排版落库成半截 | 重启排队 + 续接消息落库，重启后自动续上 |
| 自身仓库里混着运行数据 | 文件树/搜索/统计被 `data/`、`WorkSpace/` 淹没 | 自身项目的忽略目录 `SELF_IGNORED_DIRS` |

三个组成部分：

```
start-self.bat
 ├─ node scripts/self-dev.mjs        监督进程：typecheck + build → launch
 │    └─ node Backend/dist/index.js  后端（MONTHDEV_SELF_DEV=1，IPC 通道，不启用 watch）
 └─ npm run dev                     MonthDev/ 前端（Vite HMR，前端改动即时生效）
```

## 2. 启动方式对比

| 启动方式 | 后端运行形态 | 改后端源码后 | 顶栏「重启后端」 | 适用场景 |
| --- | --- | --- | --- | --- |
| `start-self.bat`（或 `node scripts/self-dev.mjs`） | `Backend/dist`，监督进程托管，无 watch | 不自动生效，需自检 + 重启 | **显示** | 自举开发（推荐） |
| `start.bat` / 手动 `npm run dev` | `tsx watch src/index.ts` | 触发 watch 重启，**会打断当前 AI 对话** | 不显示 | 日常开发、调试后端 |

判断依据：`isSupervisedSelfDev()` 要求 `process.send` 存在且 `MONTHDEV_SELF_DEV === '1'`，只有 `scripts/self-dev.mjs` 会以 IPC + 该环境变量拉起后端。

> 注意：`scripts/self-dev.mjs` 启动时会先跑一次 `npm run typecheck`，不通过则直接退出；后续每次重启同样「typecheck 通过才 build」，构建不通过时**继续使用上一次的构建产物**并打印警告，不会让后端起不来。

## 3. 内置自身项目

首次启动时 `ensureSelfProject()`（`Backend/src/services/projects.ts`）自动把当前仓库注册为内置项目，克隆下来开箱即可自举：

| 字段 | 值 |
| --- | --- |
| id | `monthdev-self`（常量 `SELF_PROJECT_ID`） |
| name | `MonthDev`（重名时自动加后缀） |
| source | `{ type: 'self', value: settings.repoRoot }`，即 `Backend/` 的上一级目录 |
| 目录 | 直接取 `settings.repoRoot`，不在 `WorkSpace/` 下复制一份 |
| Logo | 未上传自定义 Logo 时使用 `/favicon.svg` |
| 保护 | 不支持重命名（`内置自身项目不支持重命名`）、不能删除（`内置自身项目不能删除`） |

**忽略目录**：`SELF_IGNORED_DIRS = ['WorkSpace', 'data', 'Env', '.selfcheck-dist', '.trae', '.screenshots']`。仅对项目**顶层**生效，文件树（`files.ts: buildTree`）、`list_files` / `search_code`（`tools.ts`、`toolsWorkspace.ts`）、规模统计（`projectStats.ts`）、仓库扫描（`repos.ts`）、文件监听（`treeWatcher.ts`）都会跳过这些目录，避免把本地运行数据当成仓库内容。

**界面标识**：进入自身项目后，编辑器顶栏显示「自举」徽标；处于自举监督模式时额外显示「重启后端」按钮（见 §7）。

## 4. 推荐开发流程

1. 双击 `start-self.bat`（前后端各开一个窗口）。
2. 配置好模型 API Key（默认适配 DeepSeek，走 OpenAI 兼容协议）。
3. 在项目列表打开内置的 **MonthDev** 项目，进代码页，打开右侧 AI 助手（Agent 模式，主 Agent 为 July）。
4. **前端改动**（`MonthDev/src/**`）：由 Vite HMR 即时生效，无需自检。
5. **后端改动**（`Backend/src/**`）：调用 `self_check` 工具验证，按返回结果修到全部通过。
6. 自检通过后调用 `restart_backend`（或手动点顶栏「重启后端」）让改动生效。
7. 恢复连接后在同一会话继续把事做完（详见 §6.3）。

## 5. `self_check`：隔离自检流水线

`Backend/src/services/selfcheck.ts` 的 `runSelfCheck(root, { scope })`，特点是不触碰正在运行的主实例。

| 步骤名 | 命令 | 说明 |
| --- | --- | --- |
| `backend.typecheck` | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | 超时 180s |
| `backend.build` | `tsc -p tsconfig.json --outDir .selfcheck-dist` | 隔离产物目录，**不覆盖**正在运行的 `dist/`；仅在 typecheck 通过后执行 |
| `backend.smoke` | `node .selfcheck-dist/index.js`（影子实例） | 见下 |
| `frontend.build` / `frontend.typecheck` | `npm run build`（`vue-tsc -b && vite build`）/ `vue-tsc -b` | 仅在后端步骤全部通过且未取消时执行；超时 300s / 180s |

**影子实例冒烟（`backend.smoke`）**：

- 用 `mkdtemp` 建临时根目录，内含独立的 `data/`、`workspace/`、`logs/`，并清空 `DATABASE_URL`、`MONTHDEV_SELF_DEV`、`MONTHDEV_ENV_FILE`，**不读写真实数据、日志不混进 `Backend/logs`**。
- 用 `net.createServer` 取随机空闲端口，`HOST=127.0.0.1` 启动，轮询 `/api/health` 就绪（上限 35s）。
- 依次冒烟三个接口：

  | 检查 | 路径 | 断言 |
  | --- | --- | --- |
  | 健康检查 | `/api/health` | HTTP 200 且 `status === 'ok'` |
  | 项目列表 | `/api/projects` | 数组中存在 `source.type === 'self'` 的内置自身项目 |
  | Agent 列表 | `/api/agents` | 响应为数组 |

- 失败时把影子实例日志尾部（最多 400 行，最终截断到 4000 字符）附在输出里；`finally` 中结束子进程（2s 后 `taskkill /f /t`）并删除临时目录。
- 整体 `finally` 会删除 `Backend/.selfcheck-dist`，不残留产物。

**scope 取值**（工具参数）：

| scope | 行为 |
| --- | --- |
| `all`（默认） | 全流程：后端 typecheck → 隔离构建 → 影子冒烟 → 前端构建 |
| `backend` | 只跑后端三步 |
| `frontend` | 只跑前端（`npm run build`） |
| `typecheck` | 只跑两端类型检查，不构建、不启影子实例，用于快速回归 |

**可用范围**：

- 工具层校验：非自身项目调用 `self_check` 直接报错「self_check 只能在 MonthDev 自身项目中使用」。
- 运行时层过滤：`runtime.ts` 中 `self_check` 只在自身项目的可用工具列表里，非自身项目即使 Agent 配置了该工具也会被剔除。
- 工具注册：July 的内置工具列表默认包含 `self_check` 与 `restart_backend`。
- 任务卡 Agent：`runtime.ts` 的自动验收在自身项目下升级为自举验收（`开始自举验收（typecheck / 隔离构建 / 影子实例冒烟 / 前端构建）`），普通项目仍是 `typecheck / build`。

## 6. `restart_backend` 与监督重启

调用条件：自身项目 **且** 自举监督模式；否则报错「当前不是自举监督模式启动（需用 start-self.bat），无法自重启；请让用户手动重启后端」。

### 6.1 重启为什么要排队

重启会杀掉后端进程，包括**发起重启的这个会话当前这一轮**。如果立刻重启，刚写到一半的回答落库后就是半截消息。因此 `restart_backend` **只是一个信号**：

- 续接请求先落库，再调 `scheduleDeferredRestart()`。
- 每 2s（`DEFER_POLL_MS`）轮询 `listRunningAgents()`；此外本轮回答收尾时（`executeTurn` 的 `finally`）调 `kickDeferredRestart()` 立即重算一次，所以「消息全部输出完」后几乎是立刻排定重启（延迟 600ms），不用等下一个节拍。
- 统计范围：其它 July 会话的活动轮次（`listActiveTurns`）、忙碌的终端 AI（`listBusyTerminalSessions`）、运行中的任务卡 Agent（`listActiveRuns`）。**发起方自己那一轮也计入**，必须等它把回答写完。
- **只死等发起方自己这一轮**；其它 Agent（别的项目、别的会话、终端 AI、任务卡）只给 `DEFER_OTHERS_GRACE_MS = 15s` 宽限，到点就重启——它们的长任务不该把 MonthDev 的重启无限期拖住。`wait_for_others=false` 时连这 15s 也不要。
- 等待期间每 30s（`DEFER_TOUCH_MS`）刷新续接记录时间戳，避免长时间排队后记录过期。
- 5 分钟（`DEFER_MAX_WAIT_MS`）仍未空闲（发起方自己卡在等用户审批）则强制重启。
- 手动重启（界面「重启后端」按钮 → `POST /api/self/restart`）是**强制**的：直接 `scheduleSelfRestart()`，接管并取消正在排队的等待，不等任何 Agent。

工具返回里会列出正在阻塞的 Agent（`waiting_for`），并明确要求模型：**不要再调 `restart_backend`、不要再发起新的工具调用，立即写清结论并结束本轮**。

自检探针：`scripts/selfcheck/self-restart-state.mjs`（状态接口形状、非监督模式下手动重启被拒）、`scripts/selfcheck/self-restart-defer.mjs`（直接加载构建产物造假轮次，验证 queued 阶段带阻挡者、别的会话结束后只剩自己、15s 宽限用尽、自己写完 + `kickDeferredRestart()` 立刻排定重启）。

### 6.1.1 界面在什么时候上锁

`GET /api/self/status` 除了 `restart_pending`，还给出 `restart_stage`（`idle` / `queued` / `waiting` / `restarting`）与 `blocking`（阻挡重启的 Agent 名称）。前端 `backendRestartGuard` 分阶段处理：

- `queued`（等发起方本轮回答写完）/ `waiting`（等其它 Agent 的 15s 宽限）：**不上锁**。回答还在流式输出，盖遮罩会把还没写完的总结盖住；此时只加快轮询（800ms）等它真的开始。工具卡片里已经写着「已排队：本轮回答结束后自动重启」，足够告知用户。
- `restarting`（已排定重启 / 后端已掉线重建 / 手动重启）：遮罩标题「后端正在重启，请稍后」，完成后整页刷新。

> 早期的做法是 `restart_pending` 为真就立刻盖遮罩，并在 `waiting` 阶段列出阻挡者 + 「不等了，立即重启」按钮。因为 Agent 恰好在工具返回后开始写总结，遮罩几乎总是压在总结的流式输出上，所以改为：**重启信号不上锁，真开始重建才上锁**（「不等了」按钮随之取消，需要立即重启时用顶栏的「重启后端」）。

### 6.2 重启执行链

```
restart_backend（工具）
  ├─ savePendingResume()                     续接消息落库
  ├─ scheduleDeferredRestart()               排队轮询（queued：等本轮回答写完）
  ├─ 本轮回答收尾 → kickDeferredRestart()    立即重算一次
  └─ 空闲 → scheduleSelfRestart(600)
        ├─ process.send({ type: 'restart' }) 通知监督进程
        └─ 100ms 后 requestShutdown('restart')
              → 优雅关闭（watchdog 3s 兜底强退）
监督进程 self-dev.mjs
  ├─ 等后端退出，8s 未退出 taskkill 强杀
  ├─ rebuild()：typecheck 通过才 build（失败则沿用旧产物）
  └─ launch() 重新拉起后端
后端启动（index.ts）
  ├─ takePendingResumes() 取出即删
  ├─ app.listen 成功、服务就绪
  └─ resumePendingTurn(record) 逐条自动续接，日志「自举重启完成，已自动续接被中断的会话」
```

优雅关闭（`Backend/src/index.ts`）顺序：终端会话 → 接口测试 → `app.close()`（`forceCloseConnections: true`，避免 SSE 长连接拖住关闭）→ 关闭 SQLite；全程有 3s watchdog，超时直接退出，确保重启总能继续。

### 6.3 续接消息（跨重启接着干）

| 项 | 实现 |
| --- | --- |
| 存储位置 | `app_settings` 键 `self.restart_resumes`（JSON 数组） |
| 粒度 | **按会话各存一条**，同一会话只保留最新一条，多个会话互不覆盖 |
| 有效期 | 10 分钟（`RESUME_TTL_MS`），取出时过期记录直接丢弃 |
| 兼容 | 旧版单条键 `self.restart_resume` 在取出时一并带出 |
| 续接内容 | `message`（模型传入的 `resume_prompt`，截断至 2000 字符；为空用默认续接语）+ `payload` |
| payload 复现 | 记录本轮对话参数 `mode / approval_mode / model_id / skill_id / active_file / scope`，在同一条会话里按同样上下文再发起一轮 |
| 失败处理 | 单条续接失败只记 warn 日志（`自举重启后的自动续接失败`），不影响其它会话 |

被重启打断的进行中消息由 `interruptStreamingMessages()` 收尾为「已中断」；重启前未结束的任务卡运行由 `failOrphans()` 标记失败并清理其隔离 worktree。

## 7. 前端「重启后端」按钮

`MonthDev/src/utils/selfBackend.ts` 的 `useSelfBackendRestart()`，在 `WorkBenchView.vue` 中使用：

- 进入自身项目时调 `GET /api/self/status`，`supervised` 为真才显示按钮（`title="重新构建并重启后端，使后端改动生效"`）。
- 点击先弹确认框（提示会重新构建并中断正在进行的 AI 对话与 Agent 终端），确认后 `POST /api/self/restart`。
- 接口返回 202 后提示「后端正在重启（重新构建约需 10-60 秒），等待就绪…」，随后以指数退避轮询 `/api/health`（600ms 起、上限 3s、总上限 120s）；就绪即 `window.location.reload()`，超时则提示查看自举后端窗口日志。
- 按钮显示「重启中…」并禁用，避免重复触发。

## 8. 相关 HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/self/status` | 返回 `{ supervised, project_id }`；`supervised` 表示是否自举监督模式 |
| POST | `/api/self/restart` | 非监督模式返回 400（`当前不是自举监督模式启动，请用 start-self.bat 启动，或手动重启后端`）；成功返回 202 `{ ok: true, message: '后端正在重启' }`，100ms 后走 `scheduleSelfRestart` |

## 9. AI 侧的自举适配

**提示词**（`buildSelfDevPromptSection`，注入代码页对话、文档对话与任务卡的系统提示词）：

- 声明「当前项目是 MonthDev 的源码仓库，你正在修改运行中的 MonthDev 自己。改动要克制、聚焦，先读代码再动手」，并点明 `Backend/`（routes / services / db）与 `MonthDev/`（views / components / stores / api）的分工。
- 生效方式：前端改动 Vite 热更新即时生效；后端改动必须重新构建并重启。
- 后端可能是 watch 模式，改动会触发重启并中断当前对话——不要依赖重启当前实例验证改动。
- 验证用 `self_check`，失败就修到全部通过；通过后用 `restart_backend` 生效，调用后立即结束本轮并把接下来要做的事写进 `resume_prompt`；工具不可用时提醒用户点顶栏「重启后端」或手动重启。
- 查外部资料用 `web_search` + `web_fetch`（无需 API key，`next_offset` 续读）。
- 不要修改 `data/`、`WorkSpace/`、`.env`、`node_modules/` 等本地运行数据或依赖目录。
- 任务卡模式追加：正在独立的 Git worktree 中修改，`self_check` 对该工作区生效，完成后用 `finish` 结束。

**工具定义**（`toolDefs.ts`）：`self_check` 类别 `test` / 文案「自举校验」，`restart_backend` 类别 `command` / 文案「重启后端」。

需要查证项目以外资料时，也可在任何项目里使用 `web_search` / `web_fetch`。

## 10. 已知边界与注意事项

- **重启一定断 SSE 流**：历史消息已落库不受影响，进行中的回复标记为已中断。只有带会话上下文的对话轮次（`ctx.checkpoint.sessionId`）才能落库续接，否则 `restart_backend` 报错「缺少会话上下文，无法安排重启后的自动续接」。
- **排队上限**：其它 Agent 迟迟不结束，最多等 5 分钟后强制重启；续接记录 TTL 为 10 分钟，排队期间会被自动刷新时间戳。
- **仅监督模式支持自重启**：`start.bat` / `npm run dev` 下 `restart_backend` 直接报错，需手动重启后端（watch 模式下保存源码即重启，但会中断对话）。
- **隔离性**：影子实例用临时数据目录 + 随机端口，不会碰真实 SQLite 与日志；`Backend/.selfcheck-dist` 用后即删。
- **耗时**：完整 `self_check` 可能耗时 1–3 分钟；快速回归用 `scope=typecheck`。
- **不要提交或修改** `data/`、`WorkSpace/`、`.env`、`node_modules/`；这些目录在自身项目里也被忽略。

## 11. 排查清单

| 现象 | 原因与处理 |
| --- | --- |
| 顶栏没有「重启后端」按钮 | 当前不是自身项目，或不是监督模式启动（用 `start-self.bat`）；`GET /api/self/status` 可确认 `supervised` |
| `restart_backend` 报「当前不是自举监督模式启动」 | 同上，改用手动重启或换 `start-self.bat` |
| 重启后提示「构建未通过，继续使用上一次的构建产物」 | 源码 typecheck/build 失败，旧进程代码仍在跑；先修 `self_check` 的失败项 |
| 等待重启超时（前端 120s） | 看自举后端窗口日志；可能是构建失败或关闭卡住（8s 后监督进程会强杀） |
| 重启后没有自动续接 | 检查后端日志「自举重启后的自动续接失败」；确认续接记录未过期（10 分钟）且会话仍存在 |
| 影子实例未就绪 / 冒烟失败 | 输出里会附影子实例日志尾部；常见原因是启动期初始化抛错或端口/数据目录写权限问题 |
