# MonthDev

**English** | [中文](../README.md)

![MonthDev workbench UI](images/readme-hero.png)

> Open source, local-first AI development workbench — a local AI IDE that puts code, terminal, Git, API testing and an AI coding agent in one place

MonthDev (月台) is an **open-source, local-first AI development workbench** — you can also think of it as a **local AI IDE that runs in your browser**. It gathers the tools you actually use every day for Web service development into one interface: code editing, terminal, Git, API testing, docs, plus AI assistants and an AI coding agent woven through all of them. Everything is stored in local SQLite — no cloud service, no account, no hosting.

The AI is not a bolted-on plugin: the code page, docs page and terminal all ship a built-in assistant, backed by a customizable "month" agent family and sub-agents (chat / plan / dev / test / review / ops). They can read and write code, run commands, maintain a task list, search the web — and even **develop MonthDev itself (self-hosting)**. Models default to DeepSeek over the OpenAI-compatible protocol, so any compatible provider works.

It is not another IDE trying to out-build VS Code's editor core. It is a **local delivery workbench for individuals and small teams** — less tool switching, AI across every step, while keeping the code simple and the protocol clear so anyone can fork it and make it their own.

[![License](https://img.shields.io/badge/License-MIT-green.svg)](../LICENSE)
![Node](https://img.shields.io/badge/Node.js-20%2B-brightgreen)
![Vue](https://img.shields.io/badge/Vue-3-42b883)
![Fastify](https://img.shields.io/badge/Fastify-5-000000)
![AI](https://img.shields.io/badge/AI-OpenAI%20compatible-412991)
![Local First](https://img.shields.io/badge/local--first-no%20account%2C%20no%20cloud-4caf50)

## Why MonthDev

- **One place**: writing code means opening a terminal, committing to Git, calling APIs, reading docs — here they are all adjacent panels of the same project, sharing one project context.
- **A distinctive control panel**: open a project and get the whole picture first — project info, common scripts, code size, terminal list, and a "decisions" list the AI can break down, so the project's state is clear at a glance.
- **AI is a native module, not a plugin**: the code page, docs and terminal all have a built-in assistant. A "month" agent family and sub-agents come bundled; agents support tool injection, prompt debugging, run history, steps and summaries, usage stats, retry and branching, plus web search (`web_search` / `web_fetch`). Models default to DeepSeek over an OpenAI-compatible API, making other providers easy to add.
- **Governance, not just permissions handed out**: command allow/deny lists (including a hard blacklist that cannot be overridden), file write guard, read/write and command permissions, approval modes (ask per step / auto approve) and two-level rules (global + project) — tighten per agent or per project.
- **Local and secure, your data is yours**: backend and frontend both run locally, all data lives in local SQLite; credentials such as SSH are stored encrypted — never uploaded, never hosted, never through a third-party cloud.
- **Simple and hackable**: MIT licensed; Vue 3 + Fastify + SQLite with no heavy abstraction, separated frontend/backend and modules split by business domain — easy to read, modify and build on.
- **Self-hosting development**: on first launch a built-in "MonthDev" project is registered, so once you configure a model you can develop MonthDev inside MonthDev. Backend changes are built and smoke-tested in an isolated shadow instance without interrupting the current conversation.

## How it compares

A one-line comparison to help you decide whether MonthDev fits:

| | VS Code + extensions | Cursor and similar AI IDEs | CLI AI agents | MonthDev |
| --- | --- | --- | --- | --- |
| Form | Desktop editor + marketplace | Desktop AI IDE | Agent in the terminal | Local Web workbench (browser) |
| Editor | Full VS Code language services | VS Code core | No editor | Monaco: browsing, viewing, light edits and AI collaboration |
| Tool surface | Install and configure each extension | Coding-focused | Coding- and command-focused | Native code, terminal, Git, API testing and docs sharing one project context |
| Data and accounts | Depends on extensions | Most require sign-in; some features in the cloud | Local | All in local SQLite, no account, no hosting |
| Extensibility | Write extensions | Closed source | Mostly open-source CLIs | MIT, Vue 3 + Fastify + SQLite, modules split by domain, easy to read and change |

## Scope and boundaries

We do one thing well first: **a local, all-in-one workbench for Web service development**.

- The features themselves are generic (files, terminal, Git and API testing are not language-bound), but today's experience and defaults favour Web backend / full-stack projects.
- AI currently defaults to **DeepSeek** (`https://api.deepseek.com/v1`) over the OpenAI-compatible protocol; other models, a desktop shell and a plugin system are left for the community to add as needed.
- The editor is Monaco: its strength is browsing, viewing, light edits and AI collaboration — it does not aim to replace VS Code's full language services and debugging ecosystem.

If you agree with the direction of "integrated tools + local data sovereignty + observable AI collaboration", fork it and make it yours — and send general improvements back upstream.

## Features

- **Code workbench**: file tree, Monaco editor, Markdown preview, image preview, multi-tab and diff view
- **Control panel**: project info, common scripts, project size stats, terminal list, decisions list (AI can break down items and run them directly)
- **Terminal**: local terminal, SSH remote terminal, file browsing and a built-in non-intrusive CLI agent (runs commands in the current terminal and reads their output, switchable to manual confirmation)
- **Docs**: inside a project, two blocks — project docs (`md-docs/`, categorised) and user docs (a local library that can sync with a remote repository), with Markdown preview and the docs AI assistant side by side
- **Version control**: opened from the Git icon in the code page top bar — status, branches, commit, push, history and patch view
- **Database**: connections are global (no per-project scope), and the sidebar drills down connection → database → table
- **API testing**: HTTP requests, variables and secrets, assertions, SSE / WebSocket, run reports and history
- **Agent management**: custom agents, tool injection, prompt debugging, run history, steps and summaries
- **AI chat**: DeepSeek by default; session history, context compaction, image input, advanced model parameters, usage stats, retry and branching; agents support parallel read-only tools, multi-step task lists (`todo_write`), error-first command output summaries and `apply_patch` failure diagnostics
- **Multi-agent and skills**: a built-in "month" agent family (slots for January–December; defined today: March terminal, April docs, May code management, June data, July coding — the rest are placeholder slots configurable in the UI) plus chat / plan / dev / test / review / ops sub-agents; skills live in `Backend/skills/*.md` (built-in) or `<project>/.monthdev/skills/*.md` (project) and can be injected into prompts and restrict the tool set
- **Project-level config overrides**: two scopes — global defaults plus project overrides. Project overrides live in `.monthdev/agent.json` (shareable with the repo); API keys live in the gitignored `.monthdev/agent.local.json`. Every field can inherit from global or be overridden individually
- **Governance and security**: command allow/deny lists (a built-in hard blacklist cannot be overridden by configuration), file write guard (glob deny / allow), agent read/write and command permissions, approval modes (ask per step / auto approve), global and project rules
- **Web search**: `web_search` / `web_fetch` (Bing + 360 HTML results, no API key needed) so agents can look things up outside the project
- **Self-hosting development**: a built-in self project, `self_check` isolated validation (typecheck / isolated build / shadow-instance smoke test / frontend build) and supervised backend restart (`start-self.bat` + "restart backend" in the top bar); see the [self-hosting guide](dev/MonthDev自举开发指南.md) (Chinese)

## Feature highlights

A walkthrough of the parts you actually reach for every day.

### Navigation page: search, shortcuts and wallpaper

![Navigation page](images/导航页.jpg)

The first screen is a clean start page: the search box switches between Bing / Baidu / Google, and sites or projects can be pinned as shortcuts, then dragged into order or grouped into folders. The wallpaper accepts remote URLs or local originals (4K is stored uncompressed) with adjustable dim and blur, and a built-in default that can be restored in one click. All of it lives in your browser — nothing goes through the backend.

### Self-hosting development: develop MonthDev inside MonthDev

![Self-hosting development](images/自举开发展示.jpg)

MonthDev registers its own project: open it and let the AI change MonthDev's source. Frontend changes hot-reload through Vite; backend changes go through `self_check` (typecheck / isolated build / shadow-instance smoke test / frontend build) and are applied by a supervised restart that never cuts off the current conversation. See the [self-hosting guide](dev/MonthDev自举开发指南.md) (Chinese).

### Terminal: local / SSH with an AI assistant

![Terminal](images/终端页展示.jpg)

Open local shells and SSH remote hosts in the same page; sessions stay in the list and can be taken over at any time. The AI assistant sits next to the terminal and can see its output, so it can explain errors, assemble commands and help debug the environment without copy-paste round trips.

It is a **non-intrusive CLI agent**: nothing to install and no dedicated agent shell — the AI runs commands in the very terminal you are using, reads their output and keeps reasoning, while you can still type into the same session at any time. The default is auto-execute; switch to manual confirmation and the AI only proposes commands, which are written to the terminal when you click run. Every command still goes through the project's command policy (allow/deny lists), and on SSH sessions it can browse remote directories as well.

### Version control: status, branches, commits and history

![Built-in Git](images/内置Git展示.jpg)

Everyday Git work without leaving MonthDev: the Git icon in the code page top bar (with an uncommitted-change badge) opens the version control dialog — review changes, stage, write a commit message, switch and create branches, commit and push, with a branch graph and patch details in the history (the list loads the next page as you reach the bottom), and the AI assistant can draft commit messages from the diff. It works for the self-hosting project too, where you confirm the merge after committing.

### API testing: requests, variables, assertions and reports

![API testing](images/测试页面展示.jpg)

HTTP debugging, variables and secrets, assertions, SSE and WebSocket sessions, run reports and history in one workspace, with collections saved per project. Requests and responses can be handed straight to the AI for analysis.

### Docs: project docs and user docs

![Docs](images/文档功能展示.jpg)

In a project's Docs tab the tree has two blocks: project docs live in `md-docs/` (a project that still has the old `docs/` gets a one-click migration entry in the tree — files are never moved automatically) and are organised by category; user docs are a local library that stays the same across projects, with a remote repository button next to the block title. Markdown supports heading anchors, Mermaid diagrams and relative-path images. File tree, preview and docs AI sit side by side, relative links jump inside the app, and a README renders right where it lives. The docs AI only reads and writes project docs by default; turn on “allow April to access user docs” from the shield switch next to the user docs block title to let it read and write the user library via the `user-docs/…` prefix.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | Vue 3, TypeScript, Vite, Pinia, Monaco Editor, xterm.js, Vue Flow |
| Backend | Node.js, TypeScript, Fastify, Drizzle ORM, better-sqlite3, tsx |
| Storage | SQLite (local file, zero external dependencies) |

## Quick start

Requirements: Node.js 20+ (24 recommended), npm, Git.

```bash
git clone https://github.com/JueLai/MonthDev.git
cd MonthDev

# install dependencies
cd Backend && npm install
cd ../MonthDev && npm install
```

Environment variables (optional): copy `.env.example` to `.env` at the repository root and fill in what you need. Leaving everything empty works with defaults; to enable AI, just set your DeepSeek key:

```bash
AGENT_BASE_URL=https://api.deepseek.com/v1
AGENT_API_KEY=your DeepSeek API key
AGENT_MODEL=deepseek-chat
```

> `.env`, the local data directory `data/` and the project workspace `WorkSpace/` are already in `.gitignore` — do not commit them.

Start either way:

- On Windows, double-click `start.bat` to open the backend and frontend windows;
- Or start them manually:

```bash
# backend (dev mode, restarts when source changes)
cd Backend
npm run dev

# frontend (Vite, proxies /api to 8100)
cd ../MonthDev
npm run dev
```

URLs:

- Frontend: <http://localhost:5173>
- Backend: <http://127.0.0.1:8100>

### Common scripts

| Location | Command | Description |
| --- | --- | --- |
| Backend | `npm run dev` | Dev mode (tsx watch hot reload) |
| Backend | `npm run build` | Compile TypeScript to `dist/` |
| Backend | `npm run serve` | Build and run with `node dist/index.js` |
| Backend | `npm run typecheck` | Type check |
| MonthDev | `npm run dev` | Vite dev server |
| MonthDev | `npm run build` | Type check and build for production |

## Self-hosting development (develop MonthDev with MonthDev)

> Full details (self-check steps, restart queueing and auto-resume, troubleshooting) are in the [self-hosting guide](dev/MonthDev自举开发指南.md) (Chinese).

On first launch, a built-in **MonthDev** project appears in the project list (source: "built-in self project", using MonthDev's own logo, cannot be renamed or deleted). It points straight at the current repository — no copying or importing.

**Workflow**

- After configuring an AI model API key, open the AI assistant on the right of the code page (Agent mode) inside the MonthDev project to edit its own source; the file path currently open in the editor is passed to the AI automatically.
- The AI enters "self-hosting mode": frontend changes take effect instantly via Vite HMR; backend changes are validated with the `self_check` tool — backend typecheck, isolated build into `Backend/.selfcheck-dist`, booting the changed backend on a temporary data directory and random port and smoke-testing `/api/health`, `/api/projects` and `/api/agents`, then building the frontend. The main instance is never restarted and the conversation is not interrupted.
- We recommend `start-self.bat` for self-hosting mode: the backend runs from build output, supervised by `scripts/self-dev.mjs` with watch disabled, so AI code edits cannot interrupt it; after `self_check` passes, click "restart backend" at the top of the project to re-check, rebuild and apply backend changes (the page reloads automatically). The regular `start.bat` still works for day-to-day development, but editing backend source there triggers a watch restart that interrupts the current AI conversation.
- Task-card agents in the self project also upgrade automatic verification to the `self_check` flow above; the self project runs in its own Git worktree, and merging is up to you after committing.

**AI tools and prompt enhancements**

- Error-first output: command and self-check output extract error lines first, then attach the tail, truncating long output — so fixable information is what you see first.
- Failure diagnostics: when `apply_patch` does not match, it shows nearby lines and the real snippet; when it matches several times it lists the line numbers; when only line-ending style differs it normalizes and retries.
- Parallel read-only tools: `list_files` / `read_file` / `search_code` / `git_status` / `git_diff` can run in parallel within one turn.
- Task list: multi-step tasks use `todo_write` to track pending / in progress / done, shown directly on the tool card.
- Prompt conventions: re-read before retrying after a failure and switch approach after two consecutive failures in the same place; distinguish retryable errors from policy denials or user rejections; answer with the conclusion and change summary first, then verification results.

**Known limits**

- "Restart backend" or a regular watch restart drops in-flight SSE streams; persisted history is unaffected and in-progress replies are marked as interrupted. The self-hosting `restart_backend` persists the turn parameters and a resume message so the same session continues automatically after the restart; a `start.bat` watch restart does not resume.

## Project layout

```
.
├── Backend/            # Node.js backend (Fastify + SQLite)
│   └── src/
│       ├── routes/     # HTTP routes, split by business module
│       ├── services/   # business modules (Git, terminal, API testing, agents, self-check, ...)
│       ├── lib/        # shared helpers (lifecycle hooks, output summaries, paths and Git, ...)
│       └── db/         # SQLite connection, schema and bootstrap
├── MonthDev/           # Vue 3 frontend
│   └── src/
│       ├── components/ # page components, grouped by feature domain
│       ├── views/      # page views and workspace layout
│       ├── stores/     # Pinia state
│       └── api/        # backend API wrappers
├── scripts/            # self-hosting supervisor (self-dev.mjs)
├── .env.example        # environment variable example
├── start.bat           # Windows one-click start (dev mode)
└── start-self.bat      # Windows one-click start in self-hosting mode (backend dist + restartable)
```

## Configuration

See [.env.example](../.env.example) for common environment variables. Main options:

- `DATA_DIR`: data directory; relative paths resolve against the repository root; leave empty to use the system user data directory
- `PORT` / `HOST`: backend listen address, default `127.0.0.1:8100`
- `DATABASE_URL`: the backend only supports local SQLite (the data file is always `DATA_DIR/monthdev.db`); external databases such as PostgreSQL are no longer supported — leave this empty or commented out when migrating from older versions
- `CREDENTIAL_KEY`: Fernet key used to encrypt stored credentials such as SSH connections; set your own
- `AGENT_BASE_URL` / `AGENT_API_KEY` / `AGENT_MODEL`: AI API configuration, DeepSeek by default
- `WORKSPACE_ROOT`: project workspace root, default `WorkSpace/` in the repository

## Contributing and extending

MonthDev is currently maintained by one person, but the architecture deliberately stays low-barrier:

- **Backend split by business module**: a capability usually maps to `Backend/src/services/<domain>/` plus a group of routes under `Backend/src/routes/`. No external middleware — SQLite works out of the box.
- **Frontend split by domain**: `MonthDev/src/components/<domain>/` mirrors `views/`, APIs are wrapped in `src/api/`, state uses Pinia.
- **No heavy framework constraints**: no microservices, no message queue, no cloud SDK — read one module and you can safely change another.
- **Develop MonthDev with MonthDev**: the repository ships a built-in self project and the self-check flow; development of this project happens inside MonthDev itself. Try self-hosting mode and send improvements.

**Areas welcome** (including but not limited to):

- More model providers and local models (DeepSeek is the default today)
- New workbench panels: Redis, Docker, message queues, deployment/release, log viewer, etc.
- Plugin / extension mechanisms and themes, so hacking doesn't require editing the source
- Editor experience, interaction details and performance
- Documentation, bug fixes, tests

**How to contribute**:

1. Fork the repository and branch off the main branch, e.g. `feat/model-provider-x` or `fix/terminal-resize`;
2. Keep changes focused; commit messages should say what changed and why; split multiple features into separate commits;
3. Before committing, run `npm run typecheck` (backend) or `npm run build` (frontend) in the relevant directory to confirm it passes;
4. Open a Pull Request describing the change and how you verified it.

You are also welcome to fork and adapt it to your own business scenario — and if a change turns out to be general, send it back upstream.

## Community

- **QQ group: 1138805886** — usage questions, feature requests, extending MonthDev and self-hosting discussion. Issues and PRs on the repository are equally welcome.

## Keywords and GitHub Topics

`ai-ide` · `ai-coding-agent` · `local-first` · `developer-tools` · `web-ide` · `vue3` · `fastify` · `sqlite` · `monaco-editor` · `self-hosted` · `llm` · `openai-compatible`

## License

Licensed under the [MIT License](../LICENSE).
