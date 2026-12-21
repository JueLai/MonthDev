# 输入框桌宠素材

本目录混放两类素材，**授权各不相同**，取用前请分别看清。社区二创图当前**不在库中**，
需要时用 `MonthDev/scripts/build-pet-art.py` 从上游现生成的。

## 一、自己生成的图

| 文件 | 来源 | 用在哪 |
|---|---|---|
| `daze.png` | 项目自行生成（原图 `source/发呆.png`） | 空闲 |
| `work.png` | 项目自行生成（原图 `source/工作.png`） | 思考、干活 |

- 原图放在 `source/`，由 `MonthDev/scripts/process-pet-frames.py` 生成：擦掉右下角生成平台
  水印 → 泛洪抠掉浅色背景（纯白 + 角色脚下的浅灰地面阴影）→ 去掉零星残留 → 裁空白 →
  等比缩放到最长边 512。
- 重新生成：`python MonthDev/scripts/process-pet-frames.py`
- 这些图不受下面那套 CC BY-NC-SA 约束。

## 二、暂时沿用的社区二创图

`whale-girl-{delighted,determined,sleepy}.webp` 是社区二创角色「鲸鱼娘 / DeepSeek 娘 /
蓝色大肥鱼」的表情图，**非 DeepSeek 官方素材**，由
`MonthDev/scripts/build-pet-art.py` 从上游抠图缩放而来。当前未接入组件，文件也未入库，
需要时运行该脚本重新生成。

- 表情原图：<https://github.com/Small-tailqwq/dsh-deep-whale>（`maid-atelier` 皮肤的
  `assets/icons/source/{delighted,determined,sleepy}.png`）
- 处理方式沿用上游 `scripts/build-maid-icons.py`：白色背景泛洪抠图 → 透明 → 等比缩放。

### 署名链（CC BY-NC-SA 4.0 要求保留完整创作链）

1. **一创（角色原作）**：上善 —— 鲸鱼娘角色形象原作者。
   <https://www.pixiv.net/users/62155430> · B 站「上善无形」
2. **二创（女仆鲸鱼娘）**：ZipZipPipe —— 在上善的鲸鱼娘基础上加入 DeepSeek 元素的女仆形象再设计
   （生成模型 GPT Image 2）。<https://www.pixiv.net/users/18604994> · B 站 ZipZipPipe
3. **三创**：Small-tailqwq —— 提供的三张表情原图与透明化处理脚本
   （dsh-deep-whale / maid-atelier）。

### 授权

按 **CC BY-NC-SA 4.0**（署名 - 非商业性使用 - 相同方式共享）提供：

- 必须保留上述完整署名链；
- **不得用于商业用途**；
- 基于素材的衍生物必须以相同协议共享。

该授权只覆盖这张 `.webp` 图，与仓库代码的授权相互独立。
