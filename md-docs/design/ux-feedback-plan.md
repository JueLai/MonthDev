# UX 反馈修改方案（4 项）

> 状态：方案 1 / 4 / 3 / 2 均已实施（见各节「实施进展」）
> 来源：一轮 UX 反馈核实后的 4 个议题（控制台 Agent 终端 / 右键菜单统一 / 执行中指令不可见 / 命令退出策略与停止失效）
> 相关代码：`MonthDev/src/components/control/TerminalListCard.vue`、`MonthDev/src/components/settings/SettingsPanels.vue`、`MonthDev/src/components/terminal/*`、`MonthDev/src/components/aichat/*`、`MonthDev/src/stores/idePrefs.ts`（待建）、`Backend/src/services/settings/store.ts`、`Backend/src/services/agents/chat.ts`、`Backend/src/services/terminal/agent.ts`、`Backend/src/services/terminal/session.ts`

已确认的前提决策：

1. IDE 界面偏好走**双写**：本地 localStorage 立即生效 + 后端 SQLite 同步（换浏览器/设备可恢复）。
2. 统一右键菜单一期**全量接入**：终端画布、对话面板、终端标签页与拆分菜单、文件树与编辑器标签页。
3. 「停止」语义 = 中断等待 + 向 PTY 写 Ctrl+C；单条命令最长等待沿用 `AGENT_COMMAND_TIMEOUT`（默认 120s）。
4. 落地顺序：**方案 1 → 方案 4 → 方案 3 → 方案 2**。

---

## 方案 1：IDE 配置入口（控制台默认不显示 Agent 终端）

### 现状

- 没有 `/settings` 路由，`SettingsPanels.vue` 只被 `AiChatSettingsDialog.vue` 复用，5 个 tab 全是治理类配置（连接与密钥 / 模型参数 / Agent / 规则 / 安全策略），没有界面偏好的位置。
- 界面习惯散落在各组件自己的 localStorage key 里：`AiChatPanel.vue`（字号、宽度、输入框高度、会话栏等 7 个）、`AiChatPet.vue`、`GitWorkspace.vue`、`stores/editor.ts`、`stores/nav.ts`。
- `TerminalListCard.vue` 的列表直接来自 `store.sessions`，Agent 终端与控制台其他信息重复展示，用户不需要看。

### 后端：复用已有 `app_settings` 表，不新建表

`Backend/src/db/bootstrap.ts:200` 已经建了通用键值表：

```sql
create table if not exists app_settings (key text primary key, value text not null, updated_at text not null)
```

配套读写封装已存在：`Backend/src/services/settings/store.ts`（`getSettingRow` / `getSetting` / `setSetting` / `deleteSetting`），沿用既有键命名习惯（`prompt.chat`、`terminal.command_policy`），新增键 **`ui.prefs`**。

1. 新增 `Backend/src/services/settings/uiPrefs.ts`
   - `getUiPrefs()`：读 `ui.prefs`，无记录时返回默认值；
   - `saveUiPrefs(patch)`：与默认值合并后写回，返回 `{ prefs, updated_at }`；
   - 字段用 zod 白名单校验，**未知 key 丢弃**（同时挡住未来有人往这里塞密钥类敏感值）。
2. `Backend/src/routes/settings.ts` 追加两个路由（沿用文件内既有的 `parseBody` + zod schema 写法）
   - `GET /settings/ui-prefs` → `{ prefs, updated_at }`
   - `PUT /settings/ui-prefs` → 收 `{ patch, updated_at }`；后端按 `updated_at` 后写胜出，返回最新值。

### 前端

3. 新增 `MonthDev/src/stores/idePrefs.ts`（核心）
   - localStorage key `monthdev:ide-prefs`，存 `{ prefs, updatedAt }`；
   - 默认值集中定义（`showAgentTerminals: true` 先保持现状，避免升级即变脸），配 `normalizePrefs()` 挡越界值（写法参考 `stores/nav.ts:107` 的 `normalizeWallpaper`）；
   - 启动先用本地值渲染（无首屏闪烁），再 `load()` 拉后端：后端 `updated_at` 更新则覆盖本地，本地更新则把本地值推回后端；
   - `setPref(key, value)`：写本地 → 更新 ref → 防抖 400ms 发起 `PUT`；失败标记 `dirty` 并提示「已保存到本地，暂未同步服务器」。
4. `MonthDev/src/api/settings.ts` 增加 `getUiPrefs` / `saveUiPrefs`。
5. 新增 `MonthDev/src/components/settings/SettingsIdeSection.vue`：分组表单（界面 / 终端 / 编辑 / 对话），首项即「控制台显示 Agent 终端」。
6. `MonthDev/src/components/settings/SettingsPanels.vue`：`PanelKey` 增加 `'ide'`，`PANELS` 增加 `{ key: 'ide', label: '界面', icon: Monitor }`，模板加一个分支——这样它会自动出现在 Agent 设置弹窗里。
7. 入口（形态未定，按推荐默认）：`MonthDev/src/views/WorkspaceLayout.vue` 顶栏 `ThemeToggle` 左侧加 `Settings` 图标按钮，点开 `AiChatSettingsDialog`；`WorkspaceLayout` 挂载时调一次 `idePrefs.load()`，保证全局只同步一次。
8. `MonthDev/src/components/control/TerminalListCard.vue`：`running` 过滤掉被隐藏的 Agent 终端，`:count` 自动跟随。

   ```ts
   const running = computed(() =>
     store.sessions.filter(
       (s) => s.state === 'running' && (ide.showAgentTerminals || s.owner !== 'agent'),
     ),
   )
   ```

   隐藏生效时在列表底部加一行「已隐藏 N 个 Agent 终端 · 显示」，点击直达 IDE 设置，避免用户误以为终端丢了。

> 注意：`TerminalPanel.vue` 的「一键回收 Agent 终端」（`stores/terminal.ts:255` `closeAgentTerminals`）是漏回收的兜底，**不受本项影响**，仍留在终端面板。

---

### 实施进展（方案 1）

- 后端：`Backend/src/services/settings/uiPrefs.ts`（白名单 `showAgentTerminals` / `chatFontSize` / `toolBlockExpand`，键 `ui.prefs`）+ `routes/settings.ts` 的 `GET/PUT /settings/ui-prefs`；`PUT` 带 `updated_at` 基线，库里更新则放弃覆盖并返回库里最新值（`applied: false`）。
- 前端：`stores/idePrefs.ts`（localStorage `monthdev.ide-prefs.v1` 先落地再防抖 400ms 同步）、`stores/ideSettings.ts`（设置弹窗开关与 tab）、`SettingsIdeSection.vue`、`SettingsPanels.vue` 的「界面」tab（全局/项目作用域都列）、`WorkspaceLayout.vue` 与 `WorkBenchView.vue` 顶栏齿轮（共用 `components/ui/IdeSettingsButton.vue`）、`TerminalListCard.vue` 过滤 + 「已隐藏 N 个 Agent 终端 · 显示」提示。
- 与本文原始写法的一处**有意差异**：默认值取 `showAgentTerminals: false`（用户明确要求控制台不显示 Agent 终端），不是「保持现状」的 `true`。
- 自检探针：`scripts/selfcheck/ui-prefs.mjs`，断言默认值 / 局部更新 / 未知字段丢弃 / 越界拒绝 / 过期基线放弃五种语义。
- 后续补充（反馈“缺一个系统参数”）：
  - 「界面」tab 在项目作用域也列出（原先被过滤，编辑器里齿轮打开的弹窗根本看不到「界面」）；项目作用域下多一行“界面偏好是全局习惯，对所有项目生效”。
  - 第二个系统参数：**对话字号**（`chatFontSize`，11–18，默认 13）。原先只存 localStorage（`monthdev.ai.chatFontSize`），现在进 `ui.prefs` 白名单，设置→界面里可调，首次读到旧键时自动搬过来；`AiChatPanel` 的 Ctrl +/-/0 仍是同一份值。
  - 后端 `normalize`/`saveUiPrefs` 改为逐字段校验：单个字段非法只把该字段退回默认，不连带弄丢其它偏好；入参越界由路由 schema 直接 400。
  - 第三个系统参数：**工具卡片默认展开**（`toolBlockExpand`，枚举 `writes` / `all` / `none`，默认 `writes`）。`AiChatToolBlock.vue` 原先写死“写入 / 删除类默认展开”，现在由这份偏好决定；工具卡片与设置界面共用同一套选项定义（`stores/idePrefs.ts` 的 `TOOL_BLOCK_EXPAND_OPTIONS`）。在设置里改了策略，未被用户手动折过的卡片立即跟随（`userToggled` 的保持用户选择）；正在运行的卡片仍会自动展开显示正在执行的命令，结束后回到偏好决定的默认状态。设置面板里把「对话字号」与这一项归入新的「对话」分组（图标 `MessageSquare`，三选一控件 `.ide-prefs__segmented`）。仅作用于代码页 / 文档页 / 接口页的对话工具卡片，终端 AI 面板的命令块不变（那边仍是全部默认收起）。
  - 本轮**未做**（用户明确表示不需要）：对话面板宽度 / 输入框高度 / 会话栏宽度等其他 localStorage 界面习惯进 `ui.prefs`——宽度类调节被判定为个性化随意调节，不当作设置项。

---

## 方案 2：统一右键菜单组件

### 现状

- 4 处自绘菜单各写各的：`TerminalTabs.vue` 的溢出菜单与右键菜单、`TerminalPanel.vue` 的 `terminal-split-menu`、`editor/TreeContextMenu.vue`（416 行）、`EditorTabs.vue`，类名/间距/阴影都不统一，也没有公共组件。
- `TerminalView.vue`（xterm 画布）与两个对话面板**完全没有** `contextmenu` 拦截，右键弹浏览器原生菜单。

### 做法

新建 `MonthDev/src/components/ui/UiContextMenu.vue`：

```
<UiContextMenu :visible :x :y :items @close />
items: Array<{ key, label, icon?, danger?, disabled?, checked? } | { separator: true }>
```

内置能力：

- `Teleport to body` + fixed 定位；靠右 / 靠下自动翻转（把 `TerminalTabs.vue:75-82` 的边界计算收进组件）；
- 点击外部、Esc、scroll、resize 自动关闭；自身 `@contextmenu.prevent`；
- 统一样式 token（`--surface` / `--border` / `--surface-hover` / `--danger-soft`）。

一期接入 4 处：

| 位置 | 动作 |
| --- | --- |
| `TerminalView.vue`（xterm 画布，新增拦截） | 复制选中 / 粘贴 / 全选 / 清空；用 `terminal.getSelection()` 取文本，并设 `rightClickSelectsWord: false` 避免 xterm 自身干预 |
| `AiChatPanel.vue`、`TerminalChatPanel.vue` 消息区（新增拦截） | 复制选中 / 复制整段 / 引用到输入框（复用现有草稿插入逻辑） |
| `TerminalTabs.vue`（两个菜单）、`TerminalPanel.vue`（`terminal-split-menu`） | 换用新组件，删掉各自 scoped 里的 `.terminal-menu*` 样式 |
| `editor/TreeContextMenu.vue`、`EditorTabs.vue` | **只换外壳**：`openCreateDialog` / `requestDelete` / `pasteNode` 等业务逻辑与 `disabled` 条件、菜单顺序一行不动 |

### 实施进展（方案 2）

- 新增 `MonthDev/src/components/ui/contextMenu.ts`（`UiMenuEntry` / `UiMenuItem` / `UiMenuSeparator` / `SEPARATOR` / `isSeparator`）与 `MonthDev/src/components/ui/UiContextMenu.vue`：
  - `:visible :x :y :items :min-width @close @select`，定位用 `clientX/clientY`，渲染后量宽高再夹回视口（靠右/靠下自动往左/往上收，边距 8px），`max-height: calc(100vh - 16px)` 内部滚动；
  - 点击外部 / Esc / 外部 scroll / resize 自动关闭（菜单**内部**滚动不算，避免长列表自己把自己关掉），自己也 `@contextmenu.prevent`；
  - 两个插槽：`#before` 在 items 上方放自定义内容（终端标签页的会话列表）、默认插槽整块自定义（文件树菜单的多分支）；样式写成非 scoped 的 `.ui-menu__*`，自定义内容直接复用同一套间距/悬停/分隔线；
  - 组件只管“外壳”：定位、外部关闭、图标/危险色/选中标记的渲染，点击条目只回传 `key`，业务逻辑完全留在调用方。
- 四处自绘菜单换外壳（各自 scoped 里的 `.terminal-menu*` / `.terminal-split-menu*` / `.tree-menu*` / `.tab-menu*` 样式已删，全库再无这些类名）：
  - `TerminalTabs.vue`：溢出菜单 = `#before` 会话列表 + items 批量关闭；会话行特有样式改名 `.terminal-pick__*`，右键菜单用 `contextItems`（关闭 / 分隔 / 批量三项）。原来手写的边界计算 `Math.min(clientX, innerWidth - 180)` 全部交给组件。
  - `TerminalPanel.vue`：拆分母菜单改用 `items`（图标 `Columns2` / `Rows2`）；按钮对齐改为 `x = max(8, rect.right - 176)`，越界由组件夹回。
  - `TreeContextMenu.vue`：只换外壳——四个分支（多选 / 空白 / 目录 / 文件）的模板逐行搬过去只改类名，业务函数、`disabled` 条件、菜单顺序一行未动（每个动作自己调 `store.closeTreeMenu()`，不依赖外壳关菜单）；组件自身不再挂 window 监听。
  - `EditorTabs.vue`：`menuItems` 计算属性按原顺序与 `disabled` 条件拼好，`handleMenuSelect` 分发回原来的 `runMenuAction` / `openDiff` / `copyPath`。
- 两处新增 `contextmenu` 拦截：
  - `TerminalView.vue`（xterm 画布）：复制选中（无选区置灰）/ 粘贴（`aiLocked` 或非运行态置灰）/ 全选 / 清空屏幕，动完把焦点还给 xterm；xterm 选项加 `rightClickSelectsWord: false` 避免自带的右键选词抢事件。
  - `AiChatPanel.vue` 与 `TerminalChatPanel.vue` 消息区：复制选中 / 复制整段 / 引用到输入框。右键落在消息上才接管（`[data-msg-id]` 定位落点消息），空白处保留浏览器原生菜单；选区非响应式，所以**右键当下**就把选中文本记下来；「引用到输入框」把选中内容（没选中就整段）接到草稿末尾、光标移到末尾，`TerminalChatPanel` 为此补了 textarea 的 `input` ref。助手消息的整段文本：AI 面板取正文块、终端面板把 text/command/step 块拼起来。
  - 复制走 `navigator.clipboard`，非安全上下文回退 `execCommand('copy')`（复用各自文件里的复制提示 toast）。
- 本项无自检探针（菜单交互无法在影子实例里断言），由 `self_check` 的 typecheck + 构建保证；交互需手测，手测清单见 `md-docs/design/ux-feedback-acceptance.md` 第一节。

#### 修订（用户验收反馈）

首轮验收发现三类问题，已收口：

1. **同时出现多个菜单**：`UiContextMenu` 换成模块级单例——用一个 `<script lang="ts">` 块存 `openMenu` 引用，任何实例变成可见时先关掉上一个，同时只存在一个菜单（每处菜单之前只知道自己的开关状态）。
2. **多处区域右键仍是原生菜单**：新增 `MonthDev/src/utils/globalContextMenu.ts`，`installGlobalContextMenu()` 在 `main.ts` 里装到 window 的**捕获阶段**，统一 `preventDefault()`，浏览器原生菜单全站不再出现（终端画布、目录树、对话框外部、面板背景等没自定义菜单的地方现在静默）；**唯一放行** `.monaco-editor`（它自带一整套右键菜单）。
3. **输入框、顶栏导航没有拦截**：
   - 右键落在 `input` / `textarea` / `contenteditable` 上时弹全局编辑菜单 `UiTextEditMenu.vue`（挂在 `App.vue`）：撤销 / 重做 / 剪切 / 复制 / 粘贴 / 全选；条目上 `@mousedown.prevent` 保住输入框焦点与选区（否则点菜单会把焦点抢走，`execCommand` 失效）；粘贴在 `execCommand('paste')` 被禁时退回 `navigator.clipboard.readText()` + `setRangeText` + 手动派发 `input`（v-model 同步）。
   - 例外：`.xterm` 内部的隐藏输入框不算输入框——xterm 的 `rightClickHandler` 会把它连同 20x20 尺寸挪到光标下，否则第二次右键终端会变成编辑菜单。
   - `WorkBenchView.vue` 顶栏 5 个模块标签加 `@contextmenu.prevent`，菜单 = 切换到该模块（当前模块置灰） / 退出项目。
   - `TerminalView.vue` 画布右键拦截从 `.terminal-pane__host` 上移到 `.terminal-pane`，工具条 / 只读遮罩 / 状态条上右键也能弹出终端菜单。
   - 聊天面板消息区的「空白处保留原生菜单」注释同步改为静默。

#### 修订二（Monaco 编辑框右键）

用户反馈「文件编辑框的右键好像用的不是一个，会同时显示」：文件编辑器的右键一直是 Monaco 自带菜单（样式与交互都与全站不一致），而全局拦截之前又把它放行了，两套菜单叠在一起。

- 新增 `MonthDev/src/utils/monacoMenu.ts`：`monacoMenuItems(editor, readOnly, extras)` 拼菜单、`placeCursorAtPointer()` 把光标放到右键位置（点在选区里不动选区，与 Monaco 自带行为一致）、`runMonacoMenuAction()` 用 `editor.focus()` + `editor.trigger('monthdev-menu', actionId)` 分发。条目：撤销 / 重做 / 剪切 / 复制 / 粘贴 / 全选 / 格式化文档，尾部再加「添加到引用」（可引用时）/「在浏览器中打开」（HTML 时）/「显示在资源管理器」/「命令面板」。Monaco action id 映射集中在一张 `ACTION_IDS` 表里。
- `MonacoEditor.vue` 与 `DiffEditor.vue` 的构造参数加 `contextmenu: false`（关掉 Monaco 自带菜单），外层包一层 `@contextmenu.prevent.stop` 开 `UiContextMenu`；diff 用 DOM 包含关系判断右键落在左栏还是右栏（比坐标比对可靠），两边都按只读拼菜单。
- `globalContextMenu.ts` 去掉 `.monaco-editor` 放行（现在全站无例外）；Monaco 内部的输入框（`.inputarea` 等）同样不弹编辑菜单，交给编辑器自己的菜单。
- `DocsWorkspace.vue` 的文档区右键从 `@contextmenu.capture.prevent.stop` 改成 `@contextmenu.prevent`：编辑器区域由 `MonacoEditor` 的 `.stop` 接管，其余（预览 / 空白）仍是文档自己的「预览模式 / 编辑模式 / 固定页宽」。
- 同时把文档区自己那套自绘 `.docs-menu` 也换成了 `UiContextMenu`（`checked` 展示模式与页宽），全库再无第二套菜单外壳。

#### 修订三（流式输出时菜单被收、md 预览接管）

1. **AI 输出时右键菜单刚弹就被收**：`UiContextMenu` 之前用 `scroll`（捕获）关菜单，而流式输出时聊天面板每个分片后都会 `el.scrollTop = el.scrollHeight` 自动跟到底部——这个程序性滚动也会触发 `scroll`，菜单弹出来就被下一次自动滚动收掉。现在改为只听用户手势：`wheel` / `touchmove`（捕获、passive），菜单内部滚动仍不关；键盘滚动与程序性滚动不再影响菜单。
2. **Markdown 预览区右键没有接管**：预览区是渲染出的 DOM（不是 input / textarea / contenteditable），全局编辑菜单管不到，原生菜单又被抑制，右键就静默了。新增 `utils/previewMenu.ts`：`previewCopyItems(selection, content)` → 「复制选中 / 复制全文」+ 分隔线，`runPreviewCopy()` 执行并返回提示文案；剪贴板写入抽到共用 `utils/clipboard.ts`（`globalContextMenu.ts` 改用）。两个预览入口都接：
   - 「代码」tab 的 md 预览（`WorkBenchView.vue`）：菜单 = 复制选中 / 复制全文 / 编辑视图（`previewMode = false`）。
   - 「文档」tab 的预览（`DocsWorkspace.vue`）：菜单 = 复制选中 / 复制全文 / 预览模式 / 编辑模式 / 固定页宽，与上面一致。
   - 两处都在右键那一刻记下 `window.getSelection()`（选区不是响应式的，菜单弹出后可能丢）。

---

## 方案 3：执行中的指令不可见

### 根因

- `Backend/src/services/agents/chat.ts:1130-1138` 的 `emitToolStart` 只发 `summary: toolSummary(call)`，而 `tools.ts:943` 把命令 `slice(0, 80)`；
- `chat.ts:546-556` 收到 `tool_start` 时写入 `detail: null`；
- 前端 `AiChatToolBlock.vue:67-71` 的 `hasDetail` 依赖 `detail?.command || detail?.output?.length || detail?.diff?.length` → **执行中的卡片不可展开**，只有 `tool_end` 之后 `detail.command` 才到位（`tools.ts:939-946`）。

### 改动

1. `chat.ts` 的 `emitToolStart`：对 `run_command` / `run_in_terminal` / `send_terminal_input` 附带 `detail: { command, cwd }`（`call.arguments` 里已有）。
2. `chat.ts` 的 `applyAssistantEvent` 的 `tool_start` 分支：改为 `detail: event.detail ?? null`（落库后历史消息也能展开）。
3. 前端逻辑无需改动：`hasDetail` 已兼容，`AiChatToolBlock.vue:158-166` 的 watch 会在 `streaming` 时自动展开；可选给运行中卡片标题加 `:title` 悬浮显示完整命令。
4. 终端 AI 面板单独一条：`Backend/src/services/terminal/agent.ts` 写命令前 emit 一个 `step_start`（带 `command`），`TerminalChatPanel.vue` 渲染「正在执行：…」。需要同步扩展 `TerminalChatEvent` 类型与 `stores/terminalChat.ts` 的 block 处理。

### 实施进展（方案 3）

- `Backend/src/services/agents/chat.ts`：新增 `toolStartDetail(name, args)`——`run_command`（command + cwd）、`run_in_terminal`、`send_terminal_input`（command + 已知的 terminalId）在执行中就带上 detail；`emitToolStart` 非空时一并下发，`applyAssistantEvent` 的 `tool_start` 分支改为 `detail: event.detail ?? null`（落库后历史消息也能直接展开）。
- 前端：`api/aiChat.ts` 的 `tool_start` 事件补 `detail?: AiToolDetail | null`；`stores/aiChat.ts` 建块时带上 detail，重放幂等分支已有块只补不覆盖。`AiChatToolBlock.vue` 的 `hasDetail` 已兼容、`streaming && hasDetail` 的 watch 会自动展开，无需改；额外给摘要行加了 `:title`（仅运行中）以便看到被 80 字截断的完整命令。
- 终端 AI 面板：`services/terminal/agent.ts` 在写入 `run_command` 前 emit `step_start`；`TerminalChatEvent` 增加 `step_start`；`stores/terminalChat.ts` 用 `pendingCommand` 跟踪“已写入但输出未回”的命令（收到同命令的 `step` / `done` / `error` / 停止时清掉），`TerminalChatPanel.vue` 渲染带 spinner 的「正在执行：…」行。
- 本项无自检探针：两条链路的可见行为都依赖真实模型输出，影子实例跑不起对话；由 `self_check` 的 typecheck + 构建保证。手测清单见 `md-docs/design/ux-feedback-acceptance.md` 第二节。

---

## 方案 4：命令退出策略与「停止」失效

### 现状（两条链，性质不同）

| 链路 | 超时 | 停止 | 是否通 |
| --- | --- | --- | --- |
| 代码页对话 `run_command` | `tools.ts:889` 默认 120s / 上限 600s，`execution/local.ts:196` 定时 `killProcessTree` | `ctx.signal` → `local.ts:165` onAbort kill | ✅ 通 |
| 代码页对话 `run_in_terminal` | 无超时 | signal 只中断「等输出」（`terminal/session.ts:615` `waitForOutput`），PTY 里的命令继续跑 | ❌ 不通 |
| 终端 AI 面板 | 无单条命令超时（`agent.ts` 只等 `wait_seconds` 1~30s 的输出窗口；只有整轮 `agentTimeout` 900s deadline） | `agent.ts:313` `streamComplete(messages, pushDelta)` 未传 signal；`agent.ts:183` `runCommand` 未接 signal；前端无停止按钮、`stopTerminalSession` 0 调用 | ❌ 不通 |

### 改动

1. `Backend/src/services/terminal/agent.ts`：`runChat` 已有 `signal`，把它继续往下传——`streamComplete` 的第 3 个参数与 `runCommand` / `executeTool` 的签名都加上 `signal`；每步循环开头 `if (signal.aborted) break` 并置 `status = 'stopped'`。
2. 停止端点：新增 `POST /terminal|/projects/:projectId/terminal/sessions/:sessionId/chat/stop`（`routes/terminal.ts`，同一个 `for (const prefix ...)` 循环里注册）——先 `agent.abort(sessionId)`（abort 当前轮次的 controller），再向 PTY 写 `\x03`。**不复用** 现有 `POST /sessions/:sessionId/stop`（`services/terminal/index.ts:237` 走的是 `terminate()`，会把整个终端关掉，用户连带丢掉 shell）。
3. `Backend/src/services/terminal/index.ts` 暴露 `interruptSession(projectId, sessionId)`（写 `\x03`），供上面两处复用。
4. `Backend/src/services/terminal/session.ts` 的 `runSessionCommand` 增加 `maxWaitSeconds`：到点写 `\x03` 并在返回值里标 `interrupted: true`；`tools.ts` 的 `run_in_terminal` / `send_terminal_input` 与 `agent.ts` 的 `runCommand` 都接上（默认取 `settings.agentCommandTimeout`，`AGENT_COMMAND_TIMEOUT` 可调）。这样「死等」变成「到点 Ctrl+C」。
5. 前端：`MonthDev/src/stores/terminalChat.ts` 保存 `AbortController` 并把它传给 `streamTerminalChat(..., signal)`（该参数已存在，`api/terminal.ts:150`），新增 `stop(sessionId)`：先调后端停止端点、再 abort；`TerminalChatPanel.vue` 在 `busy` 时把发送按钮换成「停止」（对齐 `AiChatPanel.vue`）。

### 实施进展（方案 4）

- `Backend/src/services/terminal/session.ts`：新增 `interrupt(session)`（向 PTY 写 `\x03`）与每条命令的起点记账 `pendingCommands`（WeakMap）。`runSessionCommand` / `sendSessionInput` 收 `maxWaitSeconds`：响应窗口 `waitBudget()` 取 `min(wait_seconds, 剩余)`，安静返回即清计时；到点仍未结束就写 Ctrl+C 并返回 `interrupted: true`。`waitForOutput` 在 `signal.aborted` 时也写一次 Ctrl+C 再抛 409（原先只中断等待，命令会继续跑）。
- `Backend/src/services/terminal/index.ts`：新增 `interruptSession(projectId, sessionId)`——只在终端 `running` 且「不在提示符」（`isAwaitingInput`）时写 Ctrl+C，避免提示符上多一个 `^C`；**不复用** `stopSession`（那是 `terminate()`，会关掉终端）。
- `Backend/src/services/terminal/agent.ts`：`activeRuns` 记每个会话当前轮次的 controller，新增 `abort(sessionId)`（`forget()` 也会顺手 abort）；`streamComplete` / `executeTool` / `runCommand` 全部接上 `signal`，每步循环开头检查 `aborted` 并置 `status = 'stopped'`；被 abort 引起的异常不再报「AI 调用失败」。`runCommand` 默认取 `settings.agentCommandTimeout` 作 `maxWaitSeconds`，返回 `interrupted`。
- `Backend/src/routes/terminal.ts`：两个前缀下都注册 `POST /sessions/:sessionId/chat/stop`（abort 推理 + 写 Ctrl+C，204，幂等）；`/run` 的 schema 增加可选 `max_wait_seconds`。
- `Backend/src/services/agents/tools.ts`：`run_in_terminal` / `send_terminal_input` 接 `settings.agentCommandTimeout`，结果与摘要带 `interrupted`（摘要追加「· 已中断」）。
- 前端：`api/terminal.ts` 增 `stopTerminalChat` 与 `status: 'stopped'` / `interrupted` 类型；`stores/terminalChat.ts` 保存 `AbortController`、`stop(projectId, sessionId)` 先打停止端点再 abort，被主动停止的消息只标 `status = 'stopped'`（不弹错误红字）；`TerminalChatPanel.vue` 在 `busy` 时把发送按钮换成红色「停止」，消息区显示灰字「已停止」。
- 自检探针：`scripts/selfcheck/terminal-stop.mjs`（停止端点幂等且不关终端、超限命令被 Ctrl+C 打断、打断后 Shell 仍可用、普通命令不误标 interrupted、不吃 Ctrl+C 的启动器被强杀且不残留子进程、停止端点能打断长命令且后续语句不执行）。
- 收尾修正（回应「点了停止还是会跑起来」的残差）：原先只在「等输出」里看 `signal.aborted`，但**写命令那一瞬**不看——模型刚返回 `run_command` 而用户同时点了停止时，命令会先写进 PTY 再被 Ctrl+C。现在：
  - `session.ts` 的 `runSessionCommand` / `sendSessionInput` 在向 PTY 写入前先判 `signal.aborted`，已停止就直接 409；
  - `terminal/agent.ts` 的 `tool_calls` 循环内也先判 `signal.aborted`，已停止时剩下的工具调用一条都不执行、置 `status = 'stopped'`。
  （代码页对话的 `chat.ts` 本来就在 `executeTool` 入口与循环内做了同样的判，无需改。）
- 收尾修正二（回应「长任务还是无法停止」——以 `pg_ctl -D … -w -t 60 start` 为例）：只写 Ctrl+C 对两类进程根本无效：
  - 自己接管/忽略 `SIGINT` 的程序；
  - `pg_ctl` 这种「拉起个子进程再原地等」的启动器——它拉起的 `postgres.exe` 是脱钩的（独立进程组），Ctrl+C 到不了，启动器自己也不退出，于是命令一路跑到 `server started` / `exit=0`，停止看起来完全没反应。

  Windows 下在 PowerShell 里跑原生程序时，Ctrl+C 只会让 PowerShell 把管道标成「待停」，它仍然要等那个原生进程自己退出，所以「写 Ctrl+C」不能是唯一手段。现在 `interrupt()` 变成两步：
  1. 先照旧写 `\x03`（能听 Ctrl+C 的程序立即停下，Shell 立刻回提示符）；
  2. 同时挂一个 **2s 的兜底定时器**（`scheduleStopEscalation`）：到点还停在「不在提示符」状态（`isAwaitingInput`）就 `killChildProcesses(shellPid)`——用 `taskkill /f /t` 杀掉 **Shell 的直接子进程（连同它们的进程树）**，Shell 本身保留，终端还能接着用；POSIX 走 `ps --ppid` + `SIGKILL`。
  - 已回到提示符则不杀（`npm run dev` 这类 Ctrl+C 一按就退的，行为不变）；
  - 新命令进来就取消兜底（`runSessionCommand` / `sendSessionInput` / `writeUser` 开头 `cancelStopEscalation()`），不会误杀下一条命令；
  - SSH 会话不升级强杀（命令在远端）；
  - 实测：强杀后 PowerShell 不会再执行同一行里排在后面的语句（`… ; Write-Output "exit=$LASTEXITCODE"` 不跑），即「停止」真的是停止。
  - 自检夹具：`scripts/selfcheck/fixtures/pg-like-launcher.mjs`（不吃 Ctrl+C 的启动器 + 脱钩子进程）与 `ignore-sigint.mjs`。
- 收尾修正三（回应「服务是常驻进程，不该等它返回」）：常驻进程（dev server、postgres、watcher、`pg_ctl -w start`）本质上不会自己退出，问题不在停不下来，而在「一开始就不应该等」。两处改成一致：
  - **新增 `background` 参数**（`runSessionCommand({ background })` / `run_in_terminal` 工具的 `background` 布尔参数 / 终端面板 `POST /run` 的 `background` 字段）：写进终端就交还，只在 `wait_seconds` 内收一段启动输出，**不应用** `maxWaitSeconds`；返回 `background: true`、`still_running: true`，且 `awaiting_input` 置 false（常驻命令不是在等人输入）。
  - **超时不再打断**：`settleCommand` 到 `maxWaitSeconds` 只是不再等（返回 `still_running: true`），不再写 Ctrl+C——否则 `pg_ctl -w start` 这种命令一等超时就把刚拉起的服务打死。真正打断只由「停止」触发。结果字段 `interrupted` 随之移除，换成 `still_running`（`still_running: true` 只表示「没回到提示符，还在跑」）。
  - **忙碌终端不再叠写命令**：`hasRunningCommand(session)` = 「我们写进去的命令还没回到提示符」；`run_in_terminal` 碰到它就报错提示先用 `read_terminal`、交互提示用 `send_terminal_input`、新命令另开 `create_terminal`（以前往这种终端写只会被当成那个进程的 stdin）。
  - 提示词同步：`prompts.ts` 规则 7 补 `background: true` 的用法与「一个终端只跑一件常驻事」，规则 8 补「超时不打断，`still_running` 说明还在跑」；终端面板 agent 的 `run_command` 工具定义与规则同步加上 `background`。
  - 自检探针 `terminal-stop.mjs` 随之改写：常驻命令 `background` 立即交还且进程确实在跑、停止能清掉启动器与脱钩子进程且同一条命令里后面的语句不执行、超时只交还控制权不打断、普通命令不误标。

---

## 落地顺序与验证

顺序：**1 → 4 → 3 → 2**（配置入口最独立；4 是 bug 优先；3 改动小；2 是纯重构、面积最大放最后）。

- 方案 1、4 会改 `Backend/src`：改完跑 `self_check`（typecheck + 隔离构建 + 冒烟 + 前端构建），通过后 `restart_backend` 生效。
- 方案 2、3 的前端部分由 Vite 热更新即时生效。
- 风险点：
  - `ui.prefs` 落在已有的 `app_settings` 表，**不需要**建表或补列，老库无需迁移；
  - `TreeContextMenu` 换外壳要保证 416 行里所有 `disabled` 条件与菜单顺序一致，逐个替换 + 手测；
  - 停止端点必须只中断本轮对话与前台进程，不能走 `closeSession`/`terminate()` 把终端关掉。
