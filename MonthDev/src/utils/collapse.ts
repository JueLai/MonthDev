/**
 * 与文件树收起一致的折叠过渡：尺寸变化 240ms 缓动，内容透明度 180ms 过渡。
 * 通过 Vue <Transition v-bind="collapseWidth | collapseHeight"> 使用，支持宽度与高度两种方向。
 * 同时收敛元素自身的 padding / border / margin，避免收起到 0 时残留一圈空白。
 */

const COLLAPSE_DURATION = 240
const COLLAPSE_FADE_DURATION = 180
const COLLAPSE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

type CollapseAxis = 'width' | 'height'

interface CollapseHooks {
  onEnter: (el: Element, done: () => void) => void
  onLeave: (el: Element, done: () => void) => void
  onEnterCancelled: (el: Element) => void
  onLeaveCancelled: (el: Element) => void
}

const cleanups = new WeakMap<Element, () => void>()

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function measure(el: HTMLElement, axis: CollapseAxis): number {
  const rect = el.getBoundingClientRect()
  const size = axis === 'width' ? rect.width : rect.height
  if (size > 0) return size
  return axis === 'width' ? el.scrollWidth : el.scrollHeight
}

/** 需要一并收敛到 0 的边缘样式（padding / border / margin） */
function edgeProperties(axis: CollapseAxis): string[] {
  return axis === 'height'
    ? [
        'padding-top',
        'padding-bottom',
        'border-top-width',
        'border-bottom-width',
        'margin-top',
        'margin-bottom',
      ]
    : [
        'padding-left',
        'padding-right',
        'border-left-width',
        'border-right-width',
        'margin-left',
        'margin-right',
      ]
}

function readEdges(el: HTMLElement, properties: string[]): Record<string, string> {
  const computed = window.getComputedStyle(el)
  const values: Record<string, string> = {}
  for (const property of properties) {
    values[property] = computed.getPropertyValue(property) || '0px'
  }
  return values
}

function clearInline(el: HTMLElement, properties: string[]): void {
  el.style.transition = ''
  el.style.overflow = ''
  el.style.opacity = ''
  el.style.width = ''
  el.style.height = ''
  el.style.minWidth = ''
  el.style.minHeight = ''
  el.style.pointerEvents = ''
  for (const property of properties) el.style.removeProperty(property)
}

function cleanup(el: Element, properties: string[]): void {
  const cancel = cleanups.get(el)
  if (cancel) {
    cancel()
    cleanups.delete(el)
  }
  clearInline(el as HTMLElement, properties)
}

function createCollapseHooks(axis: CollapseAxis): CollapseHooks {
  const edges = edgeProperties(axis)

  function animate(el: Element, done: () => void, entering: boolean): void {
    const node = el as HTMLElement
    cleanup(node, edges)
    if (prefersReducedMotion()) {
      done()
      return
    }

    const target = measure(node, axis)
    const edgeValues = readEdges(node, edges)
    const startEdges = entering ? '0px' : null
    const endEdges = entering ? null : '0px'

    node.style.overflow = 'hidden'
    node.style.minWidth = '0'
    node.style.minHeight = '0'
    node.style.pointerEvents = 'none'
    for (const property of edges) {
      node.style.setProperty(property, startEdges ?? edgeValues[property])
    }
    node.style[axis] = `${entering ? 0 : target}px`
    node.style.opacity = entering ? '0' : '1'
    void node.offsetWidth

    const edgeTransition = edges
      .map((property) => `${property} ${COLLAPSE_DURATION}ms ${COLLAPSE_EASING}`)
      .join(', ')
    node.style.transition = `${axis} ${COLLAPSE_DURATION}ms ${COLLAPSE_EASING}, opacity ${COLLAPSE_FADE_DURATION}ms ease, ${edgeTransition}`
    for (const property of edges) {
      node.style.setProperty(property, endEdges ?? edgeValues[property])
    }
    node.style[axis] = `${entering ? target : 0}px`
    node.style.opacity = entering ? '1' : '0'

    let finished = false
    let timer = 0
    const onEnd = (event: TransitionEvent) => {
      if (event.target !== node || event.propertyName !== axis) return
      finish()
    }
    const finish = () => {
      if (finished) return
      finished = true
      window.clearTimeout(timer)
      node.removeEventListener('transitionend', onEnd)
      cleanups.delete(node)
      clearInline(node, edges)
      done()
    }
    timer = window.setTimeout(finish, COLLAPSE_DURATION + 100)
    node.addEventListener('transitionend', onEnd)
    cleanups.set(node, () => {
      finished = true
      window.clearTimeout(timer)
      node.removeEventListener('transitionend', onEnd)
    })
  }

  return {
    onEnter: (el, done) => animate(el, done, true),
    onLeave: (el, done) => animate(el, done, false),
    onEnterCancelled: (el) => cleanup(el, edges),
    onLeaveCancelled: (el) => cleanup(el, edges),
  }
}

/** 横向收起/展开过渡，用于左右侧面板 */
export const collapseWidth: CollapseHooks = createCollapseHooks('width')

/** 纵向收起/展开过渡，用于底部面板与手风琴区块 */
export const collapseHeight: CollapseHooks = createCollapseHooks('height')
