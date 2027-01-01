/**
 * 更严格的自定义双击判定。
 *
 * 浏览器原生的 dblclick 用的是系统双击间隔（常见 500ms 以上），
 * 目录树里连续点两下（展开 / 再收起）就很容易被误判成双击进入重命名。
 * 这里要求两次点击间隔 ≤ 300ms、且位置几乎不变、目标相同才算双击；
 * 命中后清空记录，避免三击连续触发。
 */
const DOUBLE_CLICK_MS = 300
/** 两次点击允许的位移（像素）：手抖一点点仍算双击，换了行就不算 */
const DOUBLE_CLICK_PX = 6

let last: { time: number; x: number; y: number; key: string } | null = null

/** key 用节点路径：不同的行互不干扰 */
export function isTightDoubleClick(event: MouseEvent, key: string): boolean {
  if (event.button !== 0) return false
  const now = Date.now()
  const prev = last
  const hit =
    Boolean(prev) &&
    prev!.key === key &&
    now - prev!.time <= DOUBLE_CLICK_MS &&
    Math.abs(prev!.x - event.clientX) <= DOUBLE_CLICK_PX &&
    Math.abs(prev!.y - event.clientY) <= DOUBLE_CLICK_PX
  last = hit ? null : { time: now, x: event.clientX, y: event.clientY, key }
  return hit
}
