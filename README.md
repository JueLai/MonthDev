# 月台 MonthDev

> 面向本地开发的个人工作台

月台（MonthDev）是一个面向个人与小团队的本地开发工作台：在一个界面里完成代码浏览编辑、终端、文档、Git 版本管理、接口测试、数据库管理和 AI Agent 协作。

后端数据全部保存在本机 SQLite，不依赖任何云服务。

## 功能特性

- **代码工作台**：文件树、Monaco 编辑器、Markdown 预览、图片预览、多标签页与差异对比
- **项目控制面板**：项目信息、常用脚本、项目规模统计、终端列表与任务管理（支持 AI 拆解任务）
- **终端**：本地终端、SSH 远程终端、文件浏览与终端内 AI 助手
- **文档库**：文档分类管理、Markdown 预览与文档 AI 对话
- **版本管理**：Git 状态、分支、提交、推送、历史与补丁查看
- **接口测试**：HTTP 请求、变量与密钥、断言、SSE / WebSocket、运行报告与历史记录
- **数据库工作台**：PostgreSQL / MySQL / SQLite 连接管理、表结构与数据浏览、关系图、SQL 控制台（只读保护）
- **Gitea 集成**：仓库、Issue、Pull Request、成员与提交
- **Agent 管理**：自定义 Agent、工具注入、提示词调试、运行记录、步骤与摘要
- **AI 对话**：OpenAI 兼容接口（如 DeepSeek），支持代码页与文档、终端助手

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | Vue 3、TypeScript、Vite、Pinia、Monaco Editor、xterm.js、Vue Flow |
| 后端 | Node.js、TypeScript、Fastify、Drizzle ORM、better-sqlite3、tsx |
| 存储 | SQLite（本地文件） |

## 目录结构

```
.
├── Backend/            # Node.js 后端（Fastify + SQLite）
│   └── src/
│       ├── routes/     # HTTP 路由
│       ├── services/   # 业务模块（Git、终端、接口测试、数据库工作台、Agent 等）
│       └── db/         # SQLite 连接、表结构与初始化
├── MonthDev/           # Vue 3 前端
│   └── src/
│       ├── components/ # 页面组件
│       ├── views/      # 页面视图
│       ├── stores/     # Pinia 状态
│       └── api/        # 接口封装
├── .env.example        # 环境变量示例
└── start.bat           # Windows 一键启动前后端（开发模式）
```

## 快速开始

环境要求：Node.js 20+（推荐 24），npm。

### 1. 安装依赖

```bash
cd Backend && npm install
cd ../MonthDev && npm install
```

### 2. 配置环境变量（可选）

在仓库根目录复制 `.env.example` 为 `.env`，按需填写。全部留空也可以直接启动并使用默认值；接入 AI 能力时需要配置 `AGENT_BASE_URL` / `AGENT_API_KEY` / `AGENT_MODEL`。

> `.env`、本地数据目录 `data/`、项目工作区 `WorkSpace/` 已在 `.gitignore` 中忽略，不要提交到仓库。

### 3. 启动

Windows 下可直接双击 `start.bat`，会分别打开前后端窗口：

- 后端：<http://127.0.0.1:8100>（`tsx watch` 热更新）
- 前端：<http://localhost:5173>（Vite，`/api` 代理到 8100）

或手动分别启动：

```bash
# 后端（开发模式，修改源码自动重启）
cd Backend
npm run dev

# 前端
cd MonthDev
npm run dev
```

### 常用脚本

| 位置 | 命令 | 说明 |
| --- | --- | --- |
| Backend | `npm run dev` | 开发模式（tsx watch 热更新） |
| Backend | `npm run build` | 编译 TypeScript 到 `dist/` |
| Backend | `npm run serve` | 编译后以 `node dist/index.js` 启动 |
| Backend | `npm run typecheck` | 类型检查 |
| MonthDev | `npm run dev` | Vite 开发服务器 |
| MonthDev | `npm run build` | 类型检查并构建生产包 |

## 配置说明

常用环境变量见 [.env.example](.env.example)，主要配置项：

- `DATA_DIR`：数据目录，相对路径以仓库根目录为基准；留空则使用系统用户数据目录
- `PORT` / `HOST`：后端监听地址，默认 `127.0.0.1:8100`
- `CREDENTIAL_KEY`：用于加密保存 SSH / 数据库密码等凭据的 Fernet Key，建议自定义
- `AGENT_BASE_URL` / `AGENT_API_KEY` / `AGENT_MODEL`：OpenAI 兼容的大模型接口配置

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
