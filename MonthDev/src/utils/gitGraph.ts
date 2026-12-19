/**
 * 提交泳道图：按提交顺序为每条分支线分配固定列，输出逐行可直接用 SVG 绘制的线段。
 * 每行绘制「上一行到本行节点」与「本行节点到下一行」的连线，行高固定，滚动时不会错位。
 */

export interface GraphCommit {
  sha: string
  parents?: string[]
}

export type GraphSegmentKind = 'pass' | 'in' | 'out'

export interface GraphSegment {
  /** pass：贯穿整行的分支线；in：从上方汇入节点；out：从节点分叉到下方 */
  kind: GraphSegmentKind
  /** 起点列 */
  from: number
  /** 终点列 */
  to: number
  color: string
}

export interface GraphRow<T extends GraphCommit> {
  commit: T
  node: { column: number; color: string }
  segments: GraphSegment[]
}

export interface CommitGraph<T extends GraphCommit> {
  rows: Array<GraphRow<T>>
  /** 本页最多占用的泳道列数 */
  columns: number
}

const LANE_COLORS = [
  'var(--cat-blue)',
  'var(--cat-purple)',
  'var(--cat-green)',
  'var(--cat-amber)',
  'var(--cat-neutral)',
]

export function laneColor(column: number): string {
  return LANE_COLORS[column % LANE_COLORS.length]
}

/** 列中心点横坐标 */
export function laneX(column: number, laneWidth: number): number {
  return column * laneWidth + laneWidth / 2
}

/** 生成单行内一段连线的 path（直角走位 + 圆角转角） */
export function segmentPath(segment: GraphSegment, rowHeight: number, laneWidth: number): string {
  const x1 = laneX(segment.from, laneWidth)
  const x2 = laneX(segment.to, laneWidth)
  const mid = rowHeight / 2
  if (segment.kind === 'pass') return `M ${x1} 0 L ${x1} ${rowHeight}`
  if (x1 === x2) {
    return segment.kind === 'in' ? `M ${x1} 0 L ${x1} ${mid}` : `M ${x1} ${mid} L ${x1} ${rowHeight}`
  }
  const radius = Math.min(6, Math.abs(x2 - x1) / 2, mid - 1)
  const dir = x2 > x1 ? 1 : -1
  if (segment.kind === 'in') {
    // 竖直下行 → 圆角转横 → 横向汇入节点
    return `M ${x1} 0 L ${x1} ${mid - radius} Q ${x1} ${mid} ${x1 + dir * radius} ${mid} L ${x2} ${mid}`
  }
  // 从节点横向分叉 → 圆角转竖直 → 向下延伸
  return `M ${x1} ${mid} L ${x2 - dir * radius} ${mid} Q ${x2} ${mid} ${x2} ${mid + radius} L ${x2} ${rowHeight}`
}

/**
 * 按「子提交先于父提交」的顺序排列（近似 git log --date-order）。
 * 合并多个分支的提交后必须这样排，否则泳道图会出现父提交跑到子提交上面的情况。
 */
export function orderCommitsByDate<T extends GraphCommit & { date: string }>(commits: T[]): T[] {
  const bySha = new Map<string, T>()
  const pendingChildren = new Map<string, number>()
  commits.forEach((commit) => {
    bySha.set(commit.sha, commit)
    pendingChildren.set(commit.sha, 0)
  })
  commits.forEach((commit) => {
    ;(commit.parents ?? []).forEach((parent) => {
      if (!bySha.has(parent)) return
      pendingChildren.set(parent, (pendingChildren.get(parent) ?? 0) + 1)
    })
  })

  const timeOf = (commit: T) => {
    const time = new Date(commit.date).getTime()
    return Number.isNaN(time) ? 0 : time
  }

  // 没有子提交的提交就是各条分支的顶端，从这里往下走
  const ready = commits.filter((commit) => (pendingChildren.get(commit.sha) ?? 0) === 0)
  const ordered: T[] = []
  while (ready.length) {
    let newest = 0
    for (let index = 1; index < ready.length; index += 1) {
      if (timeOf(ready[index]) > timeOf(ready[newest])) newest = index
    }
    const [commit] = ready.splice(newest, 1)
    ordered.push(commit)
    ;(commit.parents ?? []).forEach((parent) => {
      const count = pendingChildren.get(parent)
      if (count === undefined) return
      pendingChildren.set(parent, count - 1)
      if (count - 1 > 0) return
      const parentCommit = bySha.get(parent)
      if (parentCommit) ready.push(parentCommit)
    })
  }
  return ordered
}

/**
 * 计算提交的泳道布局。
 * 泳道一旦分配就固定所在列，不再整体左右平移，避免跨行错位。
 */
export function buildCommitGraph<T extends GraphCommit>(commits: T[]): CommitGraph<T> {
  const rows: Array<GraphRow<T>> = []
  /** 每条泳道下一行期待的提交 sha，null 表示空位 */
  let lanes: Array<string | null> = []
  let columns = 1

  for (const commit of commits) {
    const parents = commit.parents ?? []

    // 1. 定位节点所在列：已有泳道沿用，否则抢占空位或右端新建
    let nodeColumn = lanes.indexOf(commit.sha)
    /** 该提交在新列上出现，说明上方没有连线，避免画出一条并不存在的父子线 */
    const startLane = nodeColumn < 0
    if (startLane) {
      nodeColumn = lanes.indexOf(null)
      if (nodeColumn < 0) {
        nodeColumn = lanes.length
        lanes.push(null)
      }
      lanes[nodeColumn] = commit.sha
    }
    const nodeColor = laneColor(nodeColumn)

    const segments: GraphSegment[] = []
    const incoming: number[] = []
    lanes.forEach((sha, column) => {
      if (sha === null) return
      if (sha === commit.sha) {
        incoming.push(column)
        if (startLane && column === nodeColumn) return
        segments.push({ kind: 'in', from: column, to: nodeColumn, color: laneColor(column) })
        return
      }
      // 与节点无关的泳道贯穿整行
      segments.push({ kind: 'pass', from: column, to: column, color: laneColor(column) })
    })

    // 2. 推进泳道状态
    const next = [...lanes]
    for (const column of incoming) {
      if (column !== nodeColumn) next[column] = null
    }
    next[nodeColumn] = parents[0] ?? null
    for (const parent of parents.slice(1)) {
      if (next.includes(parent)) continue
      // 优先复用本行未参与汇入的空列，其次任意空列
      let column = next.findIndex((sha, index) => sha === null && index !== nodeColumn && !incoming.includes(index))
      if (column < 0) column = next.findIndex((sha, index) => sha === null && index !== nodeColumn)
      if (column < 0) {
        next.push(null)
        column = next.length - 1
      }
      next[column] = parent
    }

    // 3. 从节点分叉到下方的新泳道
    next.forEach((sha, column) => {
      if (sha === null || lanes[column] === sha) return
      segments.push({ kind: 'out', from: nodeColumn, to: column, color: laneColor(column) })
    })

    while (next.length && next[next.length - 1] === null) next.pop()
    lanes = next

    rows.push({ commit, node: { column: nodeColumn, color: nodeColor }, segments })
    columns = Math.max(columns, lanes.length, nodeColumn + 1)
  }

  return { rows, columns }
}
