/**
 * 全局自定义 title 提示：接管原生 title，统一成应用内的深色气泡。
 * 原生 title 无法改样式，这里用事件委托在 hover / focus 时替换成自绘提示。
 */

const SHOW_DELAY = 120

let host: HTMLDivElement | null = null
let current: HTMLElement | null = null
let suppressedTitle: string | null = null
let timer: number | undefined

function ensureHost(): HTMLDivElement {
  if (host) return host
  host = document.createElement('div')
  host.className = 'app-tooltip'
  host.id = 'app-tooltip'
  host.setAttribute('role', 'tooltip')
  host.setAttribute('aria-hidden', 'true')
  document.body.appendChild(host)
  return host
}

function position(target: HTMLElement) {
  if (!host) return
  const rect = target.getBoundingClientRect()
  const box = host.getBoundingClientRect()
  const gap = 8

  let top = rect.top - box.height - gap
  if (top < 8) top = rect.bottom + gap
  let left = rect.left + rect.width / 2 - box.width / 2
  left = Math.min(Math.max(8, left), Math.max(8, window.innerWidth - box.width - 8))

  host.style.top = `${Math.round(top)}px`
  host.style.left = `${Math.round(left)}px`
}

function show(target: HTMLElement, suppressNative: boolean) {
  const text = (target.dataset.tooltip || target.getAttribute('title') || '').trim()
  if (!text) return

  if (current && current !== target) hide()
  if (current === target) return

  current = target
  suppressedTitle = null
  if (suppressNative && target.hasAttribute('title')) {
    suppressedTitle = target.getAttribute('title')
    target.removeAttribute('title')
  }

  const el = ensureHost()
  el.textContent = text
  el.classList.add('is-visible')
  position(target)
}

function hide() {
  if (timer) {
    window.clearTimeout(timer)
    timer = undefined
  }
  if (current && suppressedTitle !== null) {
    current.setAttribute('title', suppressedTitle)
  }
  current = null
  suppressedTitle = null
  host?.classList.remove('is-visible')
}

function scheduleShow(target: HTMLElement, suppressNative: boolean) {
  if (current === target) return
  if (timer) window.clearTimeout(timer)
  hide()
  timer = window.setTimeout(() => {
    timer = undefined
    show(target, suppressNative)
  }, SHOW_DELAY)
}

function closestTarget(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null
  return node.closest<HTMLElement>('[title], [data-tooltip]')
}

export function installTooltip() {
  if (typeof window === 'undefined' || window.__appTooltipInstalled) return
  window.__appTooltipInstalled = true

  document.addEventListener(
    'mouseover',
    (event) => {
      const target = closestTarget(event.target)
      if (!target) {
        hide()
        return
      }
      scheduleShow(target, true)
    },
    true,
  )

  document.addEventListener(
    'mouseout',
    (event) => {
      const target = closestTarget(event.target)
      if (!target) return
      const next = event.relatedTarget
      if (next instanceof Node && target.contains(next)) return
      if (current === target) hide()
      else if (timer) {
        window.clearTimeout(timer)
        timer = undefined
      }
    },
    true,
  )

  document.addEventListener('focusin', (event) => {
    const target = closestTarget(event.target)
    if (target) show(target, false)
  })

  document.addEventListener('focusout', () => hide())
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide()
  })
  window.addEventListener('scroll', hide, true)
  window.addEventListener('resize', hide)
}

declare global {
  interface Window {
    __appTooltipInstalled?: boolean
  }
}
