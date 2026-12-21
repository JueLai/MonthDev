import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue'
import { useToastStore } from '../stores/toast'
import { openMermaidViewer } from './mermaidViewer'
import { isDark, readToken } from './theme'

type MermaidApi = (typeof import('mermaid'))['default']

/** markdown 里的 mermaid 代码块渲染出的容器结构，见 utils/markdownMermaid.ts */
const BLOCK_SELECTOR = '.md-mermaid'
const SOURCE_SELECTOR = '.md-mermaid__source'
const CANVAS_SELECTOR = '.md-mermaid__canvas'
const TOOL_SELECTOR = '.md-mermaid__btn'

/** mermaid 主题名：深浅色各一套，切换主题后已有图表需要重画 */
export function mermaidTheme() {
  return isDark.value ? 'classic-dark' : 'classic'
}

const MAX_CACHE = 200
/** 源码 → SVG 缓存：markdown 反复重渲染（流式输出）时直接复用，图表不会闪回源码 */
const svgCache = new Map<string, string>()

function cacheKey(source: string) {
  return `${mermaidTheme()}\u0000${source}`
}

/** 已渲染过的源码可直接内联 SVG，供 markdown 插件复用 */
export function peekMermaidSvg(source: string) {
  return svgCache.get(cacheKey(source)) ?? ''
}

function rememberSvg(source: string, svg: string) {
  if (svgCache.size >= MAX_CACHE) svgCache.clear()
  svgCache.set(cacheKey(source), svg)
}

let apiPromise: Promise<MermaidApi> | null = null
let initializedTheme = ''
let renderSeq = 0
/** mermaid 内部有全局配置与解析缓存，逐个按序渲染更稳 */
let queue: Promise<void> = Promise.resolve()
/** 已排队但还没画完的容器，避免观察器重复触发时排队多次 */
const queued = new WeakSet<HTMLElement>()

/** mermaid 体积较大，只有正文里真的出现图表时才按需加载 */
async function loadApi() {
  if (!apiPromise) apiPromise = import('mermaid').then((mod) => mod.default)
  const api = await apiPromise
  const theme = mermaidTheme()
  if (initializedTheme !== theme) {
    initializedTheme = theme
    api.initialize({ securityLevel: 'strict', theme, themeVariables: themeColors() })
  }
  return api
}

/** 让图表配色跟随应用主题变量，避免出现和界面不搭的默认配色 */
function themeColors() {
  return {
    primaryColor: readToken('--surface-hover', '#eef1f5'),
    primaryTextColor: readToken('--text', '#0f1115'),
    primaryBorderColor: readToken('--border-strong', '#cbd2da'),
    secondaryColor: readToken('--surface-muted', '#f2f4f6'),
    tertiaryColor: readToken('--surface', '#ffffff'),
    mainBkg: readToken('--surface-hover', '#eef1f5'),
    nodeBorder: readToken('--border-strong', '#cbd2da'),
    lineColor: readToken('--text-subtle', '#6b7280'),
    textColor: readToken('--text', '#0f1115'),
    clusterBkg: readToken('--surface-muted', '#f2f4f6'),
    clusterBorder: readToken('--border', '#e3e6ea'),
    edgeLabelBackground: readToken('--surface', '#ffffff'),
    actorBkg: readToken('--surface-hover', '#eef1f5'),
    actorBorder: readToken('--border-strong', '#cbd2da'),
    actorTextColor: readToken('--text', '#0f1115'),
    signalColor: readToken('--text-subtle', '#6b7280'),
    signalTextColor: readToken('--text', '#0f1115'),
    noteBkgColor: readToken('--warning-soft', '#fdf1e7'),
    noteBorderColor: readToken('--warning-line', '#f0dcbb'),
    noteTextColor: readToken('--text', '#0f1115'),
    errorBkgColor: readToken('--danger-soft', '#fdecec'),
    errorTextColor: readToken('--danger', '#b42318'),
  }
}

function setState(block: HTMLElement, state: 'done' | 'error') {
  block.dataset.mermaidTheme = mermaidTheme()
  block.classList.toggle('is-rendered', state === 'done')
  block.classList.toggle('is-error', state === 'error')
}

function showError(block: HTMLElement, message: string) {
  const canvas = block.querySelector<HTMLElement>(CANVAS_SELECTOR)
  if (canvas) canvas.textContent = message
  setState(block, 'error')
}

/** mermaid 的报错正文很长，只取一行摘要，避免刷屏 */
function errorText(error: unknown) {
  if (error instanceof Error) {
    const short = (error as Error & { shortMessage?: string }).shortMessage
    return (short ?? error.message.split('\n')[0]).trim()
  }
  return 'Mermaid 图表渲染失败'
}

async function renderBlock(block: HTMLElement, api: MermaidApi) {
  const canvas = block.querySelector<HTMLElement>(CANVAS_SELECTOR)
  const source = block.querySelector(SOURCE_SELECTOR)?.textContent?.trim() ?? ''
  if (!canvas || !source) {
    block.dataset.mermaidTheme = mermaidTheme()
    return
  }
  const cached = peekMermaidSvg(source)
  if (cached) {
    canvas.innerHTML = cached
    setState(block, 'done')
    return
  }
  try {
    const { svg } = await api.render(`md-mermaid-${++renderSeq}`, source)
    rememberSvg(source, svg)
    canvas.innerHTML = svg
    setState(block, 'done')
  } catch (error) {
    showError(block, errorText(error))
  }
}

/** 渲染容器内所有还没画过（或主题已切换）的 mermaid 图表 */
export async function renderMermaidIn(root: ParentNode) {
  const theme = mermaidTheme()
  const pending = Array.from(root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)).filter(
    (block) => block.dataset.mermaidTheme !== theme && !queued.has(block),
  )
  if (!pending.length) return
  for (const block of pending) queued.add(block)

  let api: MermaidApi
  try {
    api = await loadApi()
  } catch {
    for (const block of pending) {
      queued.delete(block)
      showError(block, 'Mermaid 渲染库加载失败，请检查网络后重试')
    }
    return
  }

  queue = queue.then(async () => {
    for (const block of pending) {
      await renderBlock(block, api)
      queued.delete(block)
    }
  })
  await queue
}

/** 选成“源码模式”的图表源码：按源码记录，markdown 重渲染后仍保持用户选的视图 */
const sourceMode = new Set<string>()

/** 该图表源码当前应显示的模式，供 markdown 插件在重新渲染时带上 class */
export function mermaidBlockMode(source: string) {
  return sourceMode.has(source.trim()) ? 'source' : 'view'
}

function toggleBlockMode(block: HTMLElement, source: string) {
  const toSource = !sourceMode.has(source)
  if (toSource) sourceMode.add(source)
  else sourceMode.delete(source)
  block.classList.toggle('is-source', toSource)
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // 剪贴板 API 不可用时退回 execCommand
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
  useToastStore().success('已复制 Mermaid 源码')
}

/** 代理图表右上角工具按钮的点击：源码/视图切换、复制源码、放大查看 */
export function handleMermaidBlockClick(event: MouseEvent) {
  const target =
    event.target instanceof Element ? event.target.closest<HTMLElement>(TOOL_SELECTOR) : null
  if (!target) return
  const block = target.closest<HTMLElement>(BLOCK_SELECTOR)
  if (!block) return
  const source = block.querySelector(SOURCE_SELECTOR)?.textContent?.trim() ?? ''
  if (!source) return

  event.preventDefault()
  event.stopPropagation()

  const action = target.dataset.mermaidAction
  if (action === 'toggle') {
    toggleBlockMode(block, source)
    return
  }
  if (action === 'copy') {
    void copyText(source)
    return
  }
  const svg = block.querySelector(`${CANVAS_SELECTOR} svg`)
  if (!svg) return
  openMermaidViewer({ svg: svg.outerHTML, source })
}

/**
 * 挂到承载 markdown 渲染结果的容器上：
 * DOM 变化（新消息、重新渲染）与主题切换时自动把其中的 mermaid 代码块画成图表，
 * 并代理图表工具按钮的点击。
 */
export function useMermaidRender(container: Ref<HTMLElement | null>) {
  let observer: MutationObserver | null = null
  let attached: HTMLElement | null = null

  function run() {
    const root = container.value
    if (root) void renderMermaidIn(root)
  }

  function detach() {
    observer?.disconnect()
    observer = null
    attached?.removeEventListener('click', handleMermaidBlockClick)
    attached = null
  }

  function attach() {
    detach()
    const root = container.value
    if (!root) return
    attached = root
    root.addEventListener('click', handleMermaidBlockClick)
    observer = new MutationObserver(run)
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    run()
  }

  onMounted(attach)
  watch(container, attach)
  watch(isDark, run)
  onBeforeUnmount(detach)
}
