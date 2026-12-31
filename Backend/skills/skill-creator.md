---
id: skill-creator
name: 创建技能
description: 按项目规范创建新的技能文件（.monthdev/skills/*.md），用于用户要求新建技能或封装可复用工作流时。
slash: skill
mode: agent
tools: [list_files, read_file, search_code, write_file, apply_patch]
context: []
enabled: true
---

## 目标

把用户描述的重复性任务封装成一个代码页 AI 技能，写入当前项目的 `.monthdev/skills/<id>.md`。

## 执行步骤

1. 理解需求：从用户消息中提取或推断以下信息，信息足够就直接生成，不要反复追问：
   - 技能要完成什么任务、什么时候使用
   - 技能名称、斜杠命令（`slash`）
   - 技能是只读（`mode: chat`）还是需要修改代码或执行命令（`mode: agent`）
   - 需要哪些上下文（`git_diff` / `active_file` / `selection`）
2. 查看现有技能：先用 `list_files` 查看 `.monthdev/skills`（目录不存在就跳过），如已有同 id 文件，先 `read_file` 读取；需要覆盖时必须在回复中说明，不能悄悄覆盖。
3. 编写技能文件，格式必须符合以下规范：
   - 文件位置：`.monthdev/skills/<id>.md`
   - 文件开头是 YAML frontmatter，用 `---` 包裹，字段如下：
     - `id`：技能唯一标识，小写字母、数字、连字符（如 `commit-message`）
     - `name`：中文展示名称
     - `description`：一句话说明技能能做什么、什么时候使用（会展示在 `/` 菜单）
     - `slash`：输入框斜杠命令，仅字母数字和连字符，不含 `/`
     - `mode`：`chat`（只读，不能改代码）或 `agent`（可修改文件、执行命令）
     - `tools`：允许使用的工具子集（行内数组），为空表示沿用模式默认工具集
     - `context`：自动注入的上下文（行内数组），可选 `git_diff`、`active_file`、`selection`
     - `enabled`：`true` 或 `false`，默认 `true`
     - `user-invocable`：`false` 表示用户不能敲 `/slash` 调用（不进斜杠菜单），默认 `true`
     - `model-invocable`：`false` 表示不列入系统提示词里的「可用技能」清单（只能用户手敲），默认 `true`
   - 技能一律把消息发给模型，**不要写 `actions` / `send`**：这两个字段已废弃，加载器会告警并忽略。
   - frontmatter 之后是 Markdown 正文，写成模型可直接执行的步骤说明。
4. 技能不负责“固定动作”：内置指令（宿主自己执行、不请求模型的斜杠命令，如 `/compact` 压缩上下文、`/reload` 重载文件、`/new` 新建会话）与技能是两回事，**不要用技能去实现它们**：
   - 内置指令的注册表在 `Backend/src/services/commands/builtin.ts`（接口 `GET /api/chat/commands`，返回 `{ id, name, slash, description }[]`），执行器在前端，只能由开发者改代码新增，技能文件声明不了也调用不了。
   - 用户想要的是「不请求模型、直接做一件固定的事」时，不要硬写成技能，直接告诉用户「这类需求属于内置指令，当前没有对应的内置指令」，并给出最接近的替代做法（例如直接用工具完成）。
   - 技能的 `/slash` 不要和内置指令重名（`compact`、`reload`、`new`），重名时输入斜杠指令会优先执行内置指令。
5. 可用工具（`tools` 只能从中选择）：
   - 只读：`list_files`、`read_file`、`search_code`、`git_status`、`git_diff`
   - 写入：`write_file`、`apply_patch`、`delete_file`
   - 命令：`run_command`
   - 注意：`chat` 模式只能使用只读工具；写文件和执行命令建议仅在 `agent` 模式开放。
6. 正文写法：
   - 用中文编写，步骤明确、可执行，避免空泛描述
   - 说明输入范围、先读后做、输出格式与边界限制
   - 如涉及修改代码，强调最小改动、写清修改原因
   - 篇幅以 200~600 字为宜，避免冗长
7. 用 `write_file` 写入文件后，检查一遍格式（frontmatter 是否闭合、字段是否齐全、工具名是否已登记、`/slash` 是否与内置指令重名），然后向用户简要说明：
   - 技能文件路径、名称与 `/slash` 命令
   - 模式、工具集与上下文
   - 提示用户在输入框输入 `/<slash>` 即可调用；技能变多后可以在斜杠菜单底部点「管理技能」隐藏、设为仅手敲或置顶
8. 只创建或修改 `.monthdev/skills/` 下的技能文件，不要改动项目其他代码。

## 文件示例

普通对话技能：

```markdown
---
id: commit-message
name: 生成提交信息
description: 根据当前 Git 改动生成规范的提交信息。
slash: commit
mode: chat
tools: [git_status, git_diff, read_file]
context: [git_diff]
enabled: true
---

## 执行方法

1. 根据上下文中的 Git 改动总结本次修改。
2. 输出一行简洁的提交信息，必要时补充要点列表。
3. 不修改任何文件。
```

不要再写“动作技能”：不请求模型的固定动作（压缩上下文、重载文件、新建会话等）属于内置指令，技能一律走模型，也不能声明动作。
