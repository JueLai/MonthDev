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
   - frontmatter 之后是 Markdown 正文，写成模型可直接执行的步骤说明。
4. 可用工具（`tools` 只能从中选择）：
   - 只读：`list_files`、`read_file`、`search_code`、`git_status`、`git_diff`
   - 写入：`write_file`、`apply_patch`、`delete_file`
   - 命令：`run_command`
   - 注意：`chat` 模式只能使用只读工具；写文件和执行命令建议仅在 `agent` 模式开放。
5. 正文写法：
   - 用中文编写，步骤明确、可执行，避免空泛描述
   - 说明输入范围、先读后做、输出格式与边界限制
   - 如涉及修改代码，强调最小改动、写清修改原因
   - 篇幅以 200~600 字为宜，避免冗长
6. 用 `write_file` 写入文件后，检查一遍格式（frontmatter 是否闭合、字段是否齐全、工具名是否存在），然后向用户简要说明：
   - 技能文件路径、名称与 `/slash` 命令
   - 模式、工具集与上下文
   - 提示用户在输入框输入 `/<slash>` 即可调用
7. 只创建或修改 `.monthdev/skills/` 下的技能文件，不要改动项目其他代码。

## 文件示例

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
