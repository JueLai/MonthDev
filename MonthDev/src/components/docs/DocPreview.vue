<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Plus } from 'lucide-vue-next'
import { renderMarkdown } from '../../utils/markdown'
import { htmlToMarkdownEditable } from '../../utils/markdownEdit'
import { appendTableColumn, appendTableRow } from '../../utils/markdownFormat'
import {
  clampColumnWidth,
  applyTableWidths,
  serializeColumnWidths,
  tableColumnWidths,
  type ColumnWidth,
} from '../../utils/markdownTable'
import { useMermaidRender } from '../../utils/mermaid'
import { resolvePath } from '../../utils/path'

const props = defineProps<{
  content: string
  path: string
  projectId: string
  fullWidth?: boolean
  /** 要对齐到的锚点（跨文档跳转时由父组件传入），完成后通过 anchor-done 通知清除 */
  anchor?: string
  /** 允许在预览区直接编辑（所见即所得），编辑结果通过 update:content 回写 */
  editable?: boolean
}>()

const emit = defineEmits<{
  /** 点击了指向其他文件的链接：path 已解析成相对项目根的路径 */
  (e: 'open-link', payload: { path: string; anchor?: string }): void
  /** 传入的锚点已经滚动到位 */
  (e: 'anchor-done'): void
  /** 预览区里直接编辑后的 Markdown 源码 */
  (e: 'update:content', value: string): void
  /** 预览区里按下保存快捷键 */
  (e: 'save'): void
  /** 预览区里粘贴了图片：由父组件上传后调 insertMarkdown 插回正文 */
  (e: 'paste-images', files: File[]): void
}>()

const isPlainText = computed(() => props.path.toLowerCase().endsWith('.txt'))
/** 预览区里可以就地编辑（纯文本 .txt 不提供） */
const canEdit = computed(() => Boolean(props.editable) && !isPlainText.value)

const body = ref<HTMLElement | null>(null)
useMermaidRender(body)

/** 滚动容器：表格悬停加号按它的内容坐标定位 */
const scroller = ref<HTMLElement | null>(null)
/** 鼠标当前悬停的表格（只在可编辑时才有） */
let hoverTable: HTMLTableElement | null = null
/** 悬停表格相对滚动容器内容区的位置；null = 不显示加号 */
const tableBox = ref<{ left: number; top: number; width: number; height: number } | null>(null)
let hoverHideTimer: number | null = null
/** 悬停表格表头各列右边界的拖动手柄（用于手动调列宽） */
const colHandles = ref<{ index: number; left: number; top: number; height: number }[]>([])

/** 最近一次由预览编辑产生的 Markdown：既用来忽略 props.content 的回声，也是重渲染的依据 */
let lastEmitted: string | null = null
let composing = false
let commitTimer: number | null = null
/** 编辑过、但还没按 Markdown 重新渲染的块；只在光标离开或按保存键时才渲染 */
const dirtyBlocks = new Set<HTMLElement>()

/** 重渲染会重建 DOM，浏览器自己的撤销栈会跟着失效，所以自己记一份源码历史 */
const MAX_HISTORY = 100
let past: string[] = []
let future: string[] = []

function editContext() {
  return { projectId: props.projectId, path: props.path }
}

/** 当前要渲染的 Markdown 源码 */
function currentMarkdown(): string {
  return lastEmitted ?? props.content
}

function renderSource(source: string): string {
  if (isPlainText.value) return ''
  return renderMarkdown(source, editContext())
}

/** 图表容器等交互块保持不可编辑，避免光标跑进按钮 / SVG 里把内容改坏 */
function markAtomicBlocks(root: ParentNode | null = body.value) {
  root?.querySelectorAll<HTMLElement>('.md-mermaid').forEach((el) => {
    el.setAttribute('contenteditable', 'false')
  })
}

/** 光标所在的顶层块：重渲染以块为单位，才不会动到光标以外的内容 */
function blockOf(node: Node | null): HTMLElement | null {
  const root = body.value
  if (!root || !node) return null
  let el: HTMLElement | null = node instanceof HTMLElement ? node : node.parentElement
  while (el && el.parentElement !== root) el = el.parentElement
  return el
}

function caretRange(): Range | null {
  const selection = window.getSelection()
  return selection && selection.rangeCount ? selection.getRangeAt(0) : null
}

/** 光标是否折叠在该块末尾：只有这种时候重渲染后光标位置才是确定的（块尾），不会乱跳 */
function caretAtBlockEnd(block: HTMLElement): boolean {
  const range = caretRange()
  if (!range || !range.collapsed || !block.contains(range.startContainer)) return false
  const after = range.cloneRange()
  after.selectNodeContents(block)
  after.setStart(range.endContainer, range.endOffset)
  return after.toString().trim() === ''
}

/** 把光标放到块尾：沿最后一个有内容的子节点向下钻，避开渲染输出里的纯空白文本节点 */
function placeCaretAtEnd(block: HTMLElement) {
  const selection = window.getSelection()
  if (!selection) return
  let node: Node = block
  for (;;) {
    const children = Array.from(node.childNodes)
    const content = children.filter(
      (child) =>
        child.nodeType === Node.ELEMENT_NODE || Boolean((child.textContent ?? '').trim()),
    )
    const elements = children.filter((child) => child.nodeType === Node.ELEMENT_NODE)
    const next = content[content.length - 1] ?? elements[elements.length - 1]
    if (!next) break
    node = next
  }
  if (node.nodeType === Node.TEXT_NODE) {
    selection.collapse(node, (node.textContent ?? '').length)
    return
  }
  selection.collapse(node, node.childNodes.length)
}

/**
 * 单个顶层块还原成 Markdown：必须把块包进容器再转换，
 * 直接拿块当根转换会把块自身的标签当容器丢掉（h1 变段落、列表变纯文本）。
 */
function markdownOfBlock(block: HTMLElement): string {
  const holder = document.createElement('div')
  holder.appendChild(block.cloneNode(true))
  return htmlToMarkdownEditable(holder, editContext()).trim()
}

/**
 * 比 HTML 是否“等价”：忽略标签间的空白、单元格末尾的占位 <br>（编辑器里的空单元格 / 行尾
 * 靠它落光标，markdown-it 渲染出来的却没有），以及布局算出来的 table / th / td 内联样式。
 * 不归一化的话，每次提交都会把整张表重建，光标跟着跳。
 */
function normalizeHtml(html: string): string {
  return html
    .replace(/>\s+</g, '><')
    .replace(/<br><\/(th|td)>/gi, '</$1>')
    .replace(/<(table|th|td)\b[^>]*>/gi, (tag) => tag.replace(/\sstyle="[^"]*"/i, ''))
}

/**
 * 按 Markdown 重新渲染单个块：只替换这一个块的 DOM，其它块与光标都不动，
 * 所以不会整篇跳来跳去（整篇 innerHTML 重写正是之前乱跳的原因）。
 */
function rerenderBlock(block: HTMLElement, caretAtEnd: boolean) {
  const root = body.value
  dirtyBlocks.delete(block)
  if (!root || !root.contains(block)) return
  const markdown = markdownOfBlock(block)
  // 空块（刚按 Enter 出来的段落、删空的段落）保持原样，否则没地方落光标
  if (!markdown) return

  const holder = document.createElement('div')
  holder.innerHTML = renderSource(markdown)
  const fresh = Array.from(holder.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement,
  )
  if (!fresh.length) return
  // 渲染结果与当前 DOM 一致（普通文字输入）：不动 DOM，光标也不会被搜动
  if (fresh.length === 1 && normalizeHtml(fresh[0].outerHTML) === normalizeHtml(block.outerHTML)) return

  const fragment = document.createDocumentFragment()
  for (const el of fresh) {
    markAtomicBlocks(el)
    fragment.appendChild(el)
  }
  block.replaceWith(fragment)
  // 新渲染出来的表格还没有列宽，补一次布局
  layoutTables()
  if (caretAtEnd) placeCaretAtEnd(fresh[fresh.length - 1])
}

/** 表格悬停加号：隐藏 / 定位 */
function hideTableAdds(): void {
  if (hoverHideTimer !== null) {
    window.clearTimeout(hoverHideTimer)
    hoverHideTimer = null
  }
  hoverTable = null
  tableBox.value = null
  colHandles.value = []
}

/** 鼠标从表格移开时稍等一下再隐藏：中间要留出移到加号按钮上的时间 */
function scheduleHideTableAdds(): void {
  if (hoverHideTimer !== null) window.clearTimeout(hoverHideTimer)
  hoverHideTimer = window.setTimeout(() => {
    hoverHideTimer = null
    hoverTable = null
    tableBox.value = null
    colHandles.value = []
  }, 180)
}

function cancelHideTableAdds(): void {
  if (hoverHideTimer !== null) {
    window.clearTimeout(hoverHideTimer)
    hoverHideTimer = null
  }
}

/** 正文内容区宽度（计算列宽用） */
function contentWidth(): number {
  return body.value?.clientWidth ?? 0
}

/** 重新摆一下悬停表格的加号与列宽拖动手柄 */
function positionTableAdds(): void {
  const container = scroller.value
  const table = hoverTable
  if (!container || !table || !container.contains(table)) {
    tableBox.value = null
    colHandles.value = []
    return
  }
  const containerRect = container.getBoundingClientRect()
  const tableRect = table.getBoundingClientRect()
  // 绝对定位相对滚动容器的 padding box（内容坐标），所以要把滚动量加回去
  tableBox.value = {
    left: tableRect.left - containerRect.left + container.scrollLeft,
    top: tableRect.top - containerRect.top + container.scrollTop,
    width: tableRect.width,
    height: tableRect.height,
  }

  // 列宽手柄：表头每列右边一条，拖它就是调这一列的宽
  const header = table.querySelector('thead tr') ?? table.querySelector('tr')
  const cells = header
    ? Array.from(header.children).filter(
        (cell): cell is HTMLElement => cell.tagName === 'TH' || cell.tagName === 'TD',
      )
    : []
  colHandles.value = cells.map((cell, index) => {
    const rect = cell.getBoundingClientRect()
    return {
      index,
      left: rect.right - containerRect.left + container.scrollLeft,
      top: rect.top - containerRect.top + container.scrollTop,
      height: rect.height,
    }
  })
}

/** 给正文里所有表格算一次列宽（内容变了 / 容器宽度变了都要重算） */
function layoutTables(): void {
  const root = body.value
  if (!root || isPlainText.value) return
  const width = contentWidth()
  root.querySelectorAll<HTMLTableElement>('table').forEach((table) => applyTableWidths(table, width))
}

function handleTableHover(event: MouseEvent): void {
  if (!canEdit.value) return
  const target = event.target as HTMLElement | null
  if (!target) return
  // 鼠标移到加号按钮 / 列宽手柄上：保持显示（它们就贴在表格边上）
  if (target.closest('.doc-preview__table-add') || target.closest('.doc-preview__col-resize')) {
    cancelHideTableAdds()
    return
  }
  const table = target.closest('table')
  if (table && body.value?.contains(table)) {
    cancelHideTableAdds()
    hoverTable = table as HTMLTableElement
    positionTableAdds()
    return
  }
  if (hoverTable) scheduleHideTableAdds()
}

/** 正在拖动的那一列（null = 没在拖） */
let colResize: {
  table: HTMLTableElement
  index: number
  startX: number
  startWidth: number
  widths: ColumnWidth[]
} | null = null

/** 拖动列宽：只改被拖的那一列，其它列保持原样（auto 的继续跟随表头文字） */
function startColResize(index: number, event: PointerEvent): void {
  if (!canEdit.value || !hoverTable || event.button !== 0) return
  const table = hoverTable
  const widths = tableColumnWidths(table)
  const header = table.querySelector('thead tr') ?? table.querySelector('tr')
  const cell = header?.children[index] as HTMLElement | undefined
  if (!cell) return

  event.preventDefault()
  // 以当前实际渲染宽度为起点，避免一按下就跳
  const startWidth = Math.round(cell.getBoundingClientRect().width) || 120
  widths[index] = clampColumnWidth(startWidth)
  colResize = { table, index, startX: event.clientX, startWidth, widths }
  window.addEventListener('pointermove', handleColResizeMove)
  window.addEventListener('pointerup', handleColResizeEnd)
  document.body.classList.add('is-resizing')
}

function handleColResizeMove(event: PointerEvent): void {
  if (!colResize) return
  const next = clampColumnWidth(colResize.startWidth + (event.clientX - colResize.startX))
  colResize.widths[colResize.index] = next
  applyTableWidths(colResize.table, contentWidth(), colResize.widths)
  positionTableAdds()
}

function handleColResizeEnd(): void {
  if (!colResize) return
  const { table, widths } = colResize
  colResize = null
  window.removeEventListener('pointermove', handleColResizeMove)
  window.removeEventListener('pointerup', handleColResizeEnd)
  document.body.classList.remove('is-resizing')

  // 把新的列宽记到表格上并回写 Markdown（列宽存在表格上方的注释里）
  table.setAttribute('data-col-widths', serializeColumnWidths(widths))
  markEditingBlock()
  if (!commit(false)) layoutTables()
  positionTableAdds()
}

/** 在表格末尾加一行，并把变动回写 Markdown */
function handleAddTableRow(): void {
  if (!canEdit.value || !hoverTable) return
  // 加号拦了 mousedown，先把焦点交回正文，新行里的光标才是真的
  body.value?.focus({ preventScroll: true })
  if (!appendTableRow(hoverTable)) return
  markEditingBlock()
  commit(false)
  layoutTables()
  positionTableAdds()
}

/** 在表格最右侧加一列，并把变动回写 Markdown */
function handleAddTableColumn(): void {
  if (!canEdit.value || !hoverTable) return
  body.value?.focus({ preventScroll: true })
  if (!appendTableColumn(hoverTable)) return
  markEditingBlock()
  commit(false)
  layoutTables()
  positionTableAdds()
}

/** 重渲染前的光标位置：所在顶层块 + 块内（与全文）光标前的文本 */
interface CaretAnchor {
  /** 光标所在的顶层块序号，-1 表示不在某个块里 */
  block: number
  /** 光标之前、该块内的文本 */
  before: string
  /** 光标之前的全文文本，块序号对不上时拿它兜底 */
  beforeAll: string
}

function textBefore(root: Node, range: Range): string {
  const before = range.cloneRange()
  before.selectNodeContents(root)
  before.setEnd(range.startContainer, range.startOffset)
  return before.toString()
}

function snapshotCaret(root: HTMLElement): CaretAnchor | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!root.contains(range.startContainer)) return null

  const blocks = Array.from(root.children)
  const blockEl = blocks.find((el) => el === range.startContainer || el.contains(range.startContainer))
  return {
    block: blockEl ? blocks.indexOf(blockEl) : -1,
    before: blockEl ? textBefore(blockEl, range) : '',
    beforeAll: textBefore(root, range),
  }
}

/**
 * 在文本里找回光标：用「光标前文本」的尾巴去匹配，
 * 匹配不上就缩短一段再试（敲 `# 标题` 后 `# ` 会被渲染吃掉，所以得容错）。
 */
function locateCaret(text: string, before: string): number {
  if (!before) return 0
  for (const length of [80, 40, 20, 10, 5, 3, 2, 1]) {
    const suffix = before.slice(-length)
    if (!suffix) continue
    const at = text.lastIndexOf(suffix)
    if (at !== -1) return at + suffix.length
  }
  return text.length
}

/** 在 container 里按光标前文本把光标放回去 */
function placeCaretInside(container: HTMLElement, before: string) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const current = node as Text
    nodes.push(current)
    text += current.data
  }
  if (!nodes.length) {
    // 空块（例如刚敲出来的空段落）：光标放到块首
    window.getSelection()?.collapse(container, 0)
    return
  }

  const target = locateCaret(text, before)
  let offset = 0
  for (const node of nodes) {
    const end = offset + node.data.length
    if (target <= end) {
      window.getSelection()?.collapse(node, target - offset)
      return
    }
    offset = end
  }
  const last = nodes[nodes.length - 1]
  window.getSelection()?.collapse(last, last.data.length)
}

/** 先按原顶层块找（避免两段文字一样时跑错位置），对不上再按全文兜底 */
function restoreCaret(root: HTMLElement, anchor: CaretAnchor) {
  if (anchor.block >= 0) {
    const blockEl = root.children[anchor.block] as HTMLElement | undefined
    if (blockEl) {
      placeCaretInside(blockEl, anchor.before)
      return
    }
  }
  placeCaretInside(root, anchor.beforeAll)
}

/** 用给定的 Markdown 重渲染正文；keepCaret 时尽量把光标留在原来的位置 */
function patchBody(source: string, keepCaret = false) {
  const root = body.value
  if (!root || isPlainText.value) return
  let html = renderSource(source)
  // 空文档（删完所有内容）时留一个空段落，否则没有可放光标的节点，接着敲字也进不去
  if (canEdit.value && !html) html = '<p><br></p>'
  const before = keepCaret ? snapshotCaret(root) : null
  if (root.innerHTML !== html) root.innerHTML = html
  dirtyBlocks.clear()
  markAtomicBlocks(root)
  // 正文重渲染后悬停的表格已经不在 DOM 里，加号跟着收掉
  hideTableAdds()
  layoutTables()
  if (before !== null) restoreCaret(root, before)
}

watch(
  [() => props.path, () => props.projectId],
  () => {
    // 切文件：上一份文档的编辑状态作废，直接换成新文档的渲染结果
    lastEmitted = null
    past = []
    future = []
    patchBody(props.content)
  },
)

watch(
  () => props.content,
  () => {
    // 自己刚回写的源码回声：DOM 已经按它渲染过了，不用再动
    if (props.content === lastEmitted) return
    lastEmitted = null
    past = []
    future = []
    patchBody(props.content)
  },
  { immediate: true },
)

/**
 * 最后的非空行只是一个还没写完的 Markdown 标记（`#`、`- `、`> `、`1. `、```` 等）时不能渲染：
 * 这些标记单独渲染出来是空标题 / 空列表项，字符会被语法吃掉，用户会觉得刚敲的内容莫名消失。
 */
function isIncompleteMarker(markdown: string): boolean {
  const lines = markdown.split('\n')
  let last = ''
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].trim()) {
      last = lines[index].trim()
      break
    }
  }
  if (!last) return false
  return /^(?:#{1,6}|[-+*]|\d+[.)]|>+|`{3,}[\w+#.-]*|~{3,}|={2,}|[-*_]{3,})$/.test(last)
}

/**
 * 把正文还原成 Markdown 回写父组件，并把已经离开的块按 Markdown 重渲染。
 * 光标所在的块只有停在块尾时才渲染（渲染后光标回块尾，位置确定）；
 * 停在块中间时先不渲染，让用户接着敲，等光标移开再渲染，避免打断输入。
 */
function commit(final = false): boolean {
  if (commitTimer !== null) {
    window.clearTimeout(commitTimer)
    commitTimer = null
  }
  const root = body.value
  if (!root || !canEdit.value) return false

  const previous = currentMarkdown()
  let markdown = htmlToMarkdownEditable(root, editContext())
  // 源文档末尾有换行时继续保留，免得编辑一次就把文件末尾的换行吃掉
  if (markdown && previous.endsWith('\n')) markdown += '\n'
  let changed = false
  if (markdown !== previous) {
    past.push(previous)
    if (past.length > MAX_HISTORY) past.shift()
    future = []
    lastEmitted = markdown
    emit('update:content', markdown)
    changed = true
  }

  const caretBlock = final ? null : blockOf(caretRange()?.startContainer ?? null)
  for (const block of Array.from(dirtyBlocks)) {
    if (!root.contains(block)) {
      dirtyBlocks.delete(block)
      continue
    }
    // 还没写完的标记（`#`、`- ` 等）先不渲染，否则这些字符会被语法吃掉
    if (isIncompleteMarker(markdownOfBlock(block))) continue
    if (block === caretBlock) {
      // 光标还在这个块里：只在块尾时渲染，否则等光标离开
      if (!caretAtBlockEnd(block)) continue
      // 正在写的围栏代码块先不渲染：一旦变成 <pre>，在预览里就没法再把 ``` 关上了
      if (block.tagName === 'PRE') continue
      rerenderBlock(block, true)
    } else {
      rerenderBlock(block, false)
    }
    changed = true
  }
  return changed
}

/** 把新的源码当作当前状态：回写父组件并重渲染 */
function applyMarkdown(markdown: string, keepCaret = false) {
  lastEmitted = markdown
  emit('update:content', markdown)
  patchBody(markdown, keepCaret)
}

/** 撤销 / 重做：源码级的，因为重渲染会重建 DOM，浏览器自带的撤销栈靠不住 */
function stepHistory(redo: boolean) {
  if (commitTimer !== null) commit(false)
  const from = redo ? future : past
  const to = redo ? past : future
  const target = from.pop()
  if (target === undefined) return
  to.push(currentMarkdown())
  applyMarkdown(target, true)
}

/** 输入后稍等一下再提交：打字过程中不动 DOM，只回写源码 */
function scheduleCommit(delay = 240) {
  if (commitTimer !== null) window.clearTimeout(commitTimer)
  commitTimer = window.setTimeout(() => {
    commitTimer = null
    commit(false)
  }, delay)
}

/** 把光标所在的块记成“待渲染” */
function markEditingBlock() {
  const block = blockOf(caretRange()?.startContainer ?? null)
  if (block) dirtyBlocks.add(block)
}

function handleInput() {
  if (composing || !canEdit.value) return
  markEditingBlock()
  scheduleCommit()
}

function handleCompositionStart() {
  composing = true
}

function handleCompositionEnd() {
  composing = false
  if (!canEdit.value) return
  markEditingBlock()
  scheduleCommit()
}

function handleFocusOut(event: FocusEvent) {
  const root = body.value
  if (!root) return
  // 焦点仍在正文内部（例如点图表工具按钮）时不算离开
  const next = event.relatedTarget as Node | null
  if (next && root.contains(next)) return
  commit(true)
}

/** 光标移到其它块（点击、方向键）时，把留在身后的块渲染成 Markdown */
function handleSelectionChange() {
  if (!canEdit.value || !dirtyBlocks.size) return
  const caretBlock = blockOf(caretRange()?.startContainer ?? null)
  let leftBehind = false
  for (const block of dirtyBlocks) {
    if (block !== caretBlock) leftBehind = true
  }
  if (leftBehind) scheduleCommit(60)
}

function handleKeydown(event: KeyboardEvent) {
  if (!canEdit.value) return
  const mod = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  if (mod && key === 's') {
    event.preventDefault()
    commit(false)
    emit('save')
    return
  }
  if (mod && key === 'z') {
    event.preventDefault()
    stepHistory(event.shiftKey)
    return
  }
  if (mod && key === 'y') {
    event.preventDefault()
    stepHistory(true)
    return
  }
  if (event.key === 'Escape') {
    ;(event.target as HTMLElement | null)?.blur?.()
  }
}

/** 剪贴板里的图片：截图与网页里“复制图片”可能只有 files，也可能只写在 items 里 */
function clipboardImages(data: DataTransfer | null): File[] {
  if (!data) return []
  const files = Array.from(data.files ?? []).filter((file) => file.type.startsWith('image/'))
  if (files.length) return files
  return Array.from(data.items ?? [])
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file))
}

/** 粘贴：图片交给父组件上传后插入，其余按纯文本插入（不带外部样式结构） */
function handlePaste(event: ClipboardEvent) {
  if (!canEdit.value) return
  const images = clipboardImages(event.clipboardData)
  if (images.length) {
    event.preventDefault()
    emit('paste-images', images)
    return
  }
  const text = event.clipboardData?.getData('text/plain') ?? ''
  event.preventDefault()
  if (!text) return
  document.execCommand('insertText', false, text)
  markEditingBlock()
  scheduleCommit()
}

/** 在光标处插入一段 Markdown（父组件上传图片后调用）；光标不在正文里时追加到文末 */
function insertMarkdown(text: string) {
  if (!canEdit.value) return
  const root = body.value
  if (!root) return

  const selection = window.getSelection()
  const inBody = Boolean(selection?.rangeCount && root.contains(selection.getRangeAt(0).startContainer))
  if (inBody) {
    // 用「插入前后的源码有没有变」判断插入是否真的落到正文里（焦点丢了时会没反应）
    const before = htmlToMarkdownEditable(root, editContext())
    root.focus()
    document.execCommand('insertText', false, text)
    if (htmlToMarkdownEditable(root, editContext()) !== before) {
      markEditingBlock()
      commit(false)
      return
    }
  }

  const base = currentMarkdown().replace(/\s+$/, '')
  const markdown = `${base ? `${base}\n\n` : ''}${text}\n`
  past.push(currentMarkdown())
  future = []
  applyMarkdown(markdown)
}

defineExpose({ insertMarkdown })

/** 正文宽度变化（切页宽 / 窗口缩放）时重算表格列宽 */
let tableResizeObserver: ResizeObserver | null = null

onBeforeUnmount(() => {
  if (commitTimer !== null) commit(false)
  cancelHideTableAdds()
  window.removeEventListener('pointermove', handleColResizeMove)
  window.removeEventListener('pointerup', handleColResizeEnd)
  tableResizeObserver?.disconnect()
  tableResizeObserver = null
  document.removeEventListener('selectionchange', handleSelectionChange)
})

onMounted(() => {
  patchBody(props.content)
  document.addEventListener('selectionchange', handleSelectionChange)
  if (typeof ResizeObserver !== 'undefined' && body.value) {
    tableResizeObserver = new ResizeObserver(() => {
      layoutTables()
      if (hoverTable) positionTableAdds()
    })
    tableResizeObserver.observe(body.value)
  }
})

/** 把锚点滚到正文顶部：标题可能尚未渲染（文档还在加载），返回是否成功 */
function scrollToAnchor(anchor: string): boolean {
  const root = body.value
  if (!root) return false
  let id = anchor.trim()
  try {
    id = decodeURIComponent(id)
  } catch {
    // 锚点不是合法的转义序列时按原样使用
  }
  if (!id) return false
  const target = root.querySelector<HTMLElement>(`[id="${id.replace(/"/g, '\\"')}"]`)
  if (!target) return false
  target.scrollIntoView({ block: 'start' })
  return true
}

/** 正文或锚点变化后对齐一次：内容尚未渲染时留着待下次内容变化再试 */
watch(
  [() => props.content, () => props.anchor, () => props.path],
  () => {
    const anchor = props.anchor
    if (!anchor) return
    void nextTick(() => {
      if (scrollToAnchor(anchor)) emit('anchor-done')
    })
  },
  { immediate: true, flush: 'post' },
)

interface LinkTarget {
  /** 外部链接 */
  external?: string
  /** 同一文档内的锚点 */
  anchor?: string
  /** 目标文档路径（相对项目根） */
  path?: string
}

function parseLink(href: string): LinkTarget | null {
  const value = href.trim()
  if (!value) return null
  if (/^(?:https?:)?\/\//i.test(value)) {
    return { external: value.startsWith('//') ? `${location.protocol}${value}` : value }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return { external: value }
  const hashIndex = value.indexOf('#')
  const rawPath = (hashIndex === -1 ? value : value.slice(0, hashIndex)).split('?')[0] ?? ''
  const anchor = hashIndex === -1 ? '' : value.slice(hashIndex + 1)
  if (!rawPath) return anchor ? { anchor } : null
  let decoded = rawPath
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    // 非法的转义序列按原样使用
  }
  const path = resolvePath(props.path, decoded)
  if (!path) return null
  return { path, ...(anchor ? { anchor } : {}) }
}

/** 拦截正文里的链接点击：外部链接新窗口打开，文档链接在应用内跳转 */
function handleBodyClick(event: MouseEvent) {
  if (event.button !== 0) return
  const target = event.target as HTMLElement | null
  const link = target?.closest('a[href]') as HTMLAnchorElement | null
  if (!link) return

  const parsed = parseLink(link.getAttribute('href') ?? '')
  if (!parsed) return
  // 编辑状态下点击链接只是移动光标，Ctrl/⌘ + 点击才跳转，避免误触离开当前文档
  if (canEdit.value && !event.ctrlKey && !event.metaKey) {
    event.preventDefault()
    return
  }
  event.preventDefault()
  event.stopPropagation()

  if (parsed.external) {
    window.open(parsed.external, '_blank', 'noopener,noreferrer')
    return
  }
  if (parsed.path) {
    // 指向当前文档时只做锚点滚动，不重新加载
    if (parsed.path === props.path) {
      if (parsed.anchor) scrollToAnchor(parsed.anchor)
      return
    }
    emit('open-link', { path: parsed.path, ...(parsed.anchor ? { anchor: parsed.anchor } : {}) })
    return
  }
  if (parsed.anchor) scrollToAnchor(parsed.anchor)
}
</script>

<template>
  <div
    ref="scroller"
    class="doc-preview"
    @scroll.passive="positionTableAdds"
    @mouseover="handleTableHover"
    @mouseleave="hideTableAdds"
  >
    <pre v-if="isPlainText" class="doc-preview__plain" :class="{ 'is-full': fullWidth }">{{ content }}</pre>
    <article
      v-else
      ref="body"
      class="doc-preview__body"
      :class="{ 'is-full': fullWidth, 'is-editable': canEdit }"
      :contenteditable="canEdit ? 'true' : undefined"
      spellcheck="false"
      @click="handleBodyClick"
      @input="handleInput"
      @paste="handlePaste"
      @keydown="handleKeydown"
      @focusout="handleFocusOut"
      @compositionstart="handleCompositionStart"
      @compositionend="handleCompositionEnd"
    />
    <!-- 表格悬停时贴着表格下边 / 右边各一个加号：下方增行、右侧增列 -->
    <template v-if="canEdit && tableBox">
      <button
        type="button"
        class="doc-preview__table-add doc-preview__table-add--row"
        title="在下方新增一行"
        aria-label="在下方新增一行"
        :style="{
          left: `${tableBox.left + tableBox.width / 2}px`,
          top: `${tableBox.top + tableBox.height}px`,
        }"
        @mousedown.prevent
        @click="handleAddTableRow"
      >
        <Plus :size="13" />
      </button>
      <button
        type="button"
        class="doc-preview__table-add doc-preview__table-add--col"
        title="在右侧新增一列"
        aria-label="在右侧新增一列"
        :style="{
          left: `${tableBox.left + tableBox.width}px`,
          top: `${tableBox.top + tableBox.height / 2}px`,
        }"
        @mousedown.prevent
        @click="handleAddTableColumn"
      >
        <Plus :size="13" />
      </button>
      <!-- 表头每列右边一条拖动手柄：拖动改这一列的宽（30–300px） -->
      <div
        v-for="handle in colHandles"
        :key="handle.index"
        class="doc-preview__col-resize"
        title="拖动调整列宽"
        :style="{
          left: `${handle.left}px`,
          top: `${handle.top}px`,
          height: `${handle.height}px`,
        }"
        @mousedown.prevent
        @pointerdown="startColResize(handle.index, $event)"
      />
    </template>
  </div>
</template>

<style scoped>
.doc-preview {
  position: relative;
  flex: 1;
  min-height: 0;
  padding: 40px 32px 96px;
  overflow-y: auto;
  background: var(--surface);
}

/* 表格悬停加号：按表格边缘定位，自身中心压在表格边上 */
.doc-preview__table-add {
  position: absolute;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  transform: translate(-50%, -50%);
  transition:
    color 150ms ease,
    border-color 150ms ease,
    background-color 150ms ease;
}

.doc-preview__table-add:hover {
  border-color: var(--accent);
  background: var(--surface-hover);
  color: var(--text);
}

/* 列宽拖动手柄：压在列右边界上的一条细条，悬停时高亮成一条竖线 */
.doc-preview__col-resize {
  position: absolute;
  z-index: 3;
  width: 9px;
  cursor: col-resize;
  transform: translateX(-50%);
}

.doc-preview__col-resize::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  margin-left: -1px;
  border-radius: 1px;
  background: transparent;
  transition: background-color 150ms ease;
}

.doc-preview__col-resize:hover::after {
  background: var(--accent);
}

.doc-preview__plain {
  max-width: 708px;
  margin: 0 auto;
  color: var(--text);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.doc-preview__body {
  max-width: 708px;
  margin: 0 auto;
  color: var(--text);
  font-size: 16px;
  line-height: 1.6;
  word-break: break-word;
}

.doc-preview__body.is-full,
.doc-preview__plain.is-full {
  max-width: none;
}

/* 预览内直接编辑：去掉聚焦描边，光标用正文色 */
.doc-preview__body.is-editable {
  outline: none;
  cursor: text;
}

.doc-preview__body.is-editable:focus-visible {
  outline: none;
}

.doc-preview__body :deep(h1) {
  margin: 0 0 16px;
  font-size: 32px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.01em;
}

.doc-preview__body :deep(h2) {
  margin: 32px 0 12px;
  font-size: 24px;
  font-weight: 600;
  line-height: 1.3;
}

.doc-preview__body :deep(h3) {
  margin: 24px 0 8px;
  font-size: 20px;
  font-weight: 500;
  line-height: 1.4;
}

.doc-preview__body :deep(h4),
.doc-preview__body :deep(h5),
.doc-preview__body :deep(h6) {
  margin: 20px 0 8px;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
}

.doc-preview__body :deep(p) {
  margin: 0 0 16px;
}

.doc-preview__body :deep(a) {
  color: var(--accent);
  text-decoration: none;
}

.doc-preview__body :deep(a:hover) {
  text-decoration: underline;
}

.doc-preview__body :deep(code) {
  padding: 2px 5px;
  border-radius: 4px;
  background: var(--surface-hover);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
}

.doc-preview__body :deep(pre) {
  margin: 0 0 16px;
  padding: 16px;
  border-radius: 4px;
  background: var(--bg);
  overflow-x: auto;
}

.doc-preview__body :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: 13px;
  line-height: 1.7;
}

.doc-preview__body :deep(blockquote) {
  margin: 0 0 16px;
  padding-left: 16px;
  border-left: 3px solid var(--border);
  color: var(--text-muted);
}

.doc-preview__body :deep(ul),
.doc-preview__body :deep(ol) {
  margin: 0 0 16px;
  padding-left: 24px;
}

.doc-preview__body :deep(li) {
  margin: 4px 0;
}

.doc-preview__body :deep(table) {
  width: 100%;
  margin: 0 0 16px;
  border-collapse: collapse;
  font-size: 14px;
}

.doc-preview__body :deep(th),
.doc-preview__body :deep(td) {
  padding: 8px 12px;
  border: 1px solid var(--border);
  text-align: left;
}

.doc-preview__body :deep(th) {
  background: var(--bg);
  font-weight: 600;
}

/*
 * 空单元格（markdown 渲染出来的 <th></th> / <td></td>）里没有内容就没有行盒，
 * 整行高度塌成只剩 padding，光标比行还高、看着像定位错位。
 * 用伪元素补一个零宽字符撑起一行的高度：不进 DOM，也不会被写回 Markdown。
 */
.doc-preview__body :deep(th:empty)::after,
.doc-preview__body :deep(td:empty)::after {
  content: '\200b';
}

.doc-preview__body :deep(img) {
  display: block;
  max-width: 100%;
  margin: 16px 0;
  border-radius: 4px;
}

.doc-preview__body :deep(hr) {
  margin: 24px 0;
  border: none;
  border-top: 1px solid var(--border);
}
</style>
