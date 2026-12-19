<script setup lang="ts">
import { computed } from 'vue'
import type { GiteaHeatCell } from '../../api/gitea'

const props = withDefaults(
  defineProps<{
    cells: GiteaHeatCell[]
    /** 展示多少周 */
    weeks?: number
    /** 数据未就绪时用骨架格子占位，保持卡片高度不塌陷 */
    loading?: boolean
  }>(),
  { weeks: 52, loading: false },
)

interface Cell {
  date: string
  count: number
  level: number
}

const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']

function levelOf(count: number): number {
  if (count <= 0) return 0
  if (count <= 10) return 1
  if (count <= 20) return 2
  if (count <= 30) return 3
  return 4
}

const LEGEND_TIPS = ['0 次', '1–10 次', '11–20 次', '21–30 次', '>30 次']

function isoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

const columns = computed<Array<Array<Cell | null>>>(() => {
  const map = new Map<string, number>()
  for (const cell of props.cells) map.set(cell.date.slice(0, 10), cell.count)

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const start = new Date(today)
  start.setDate(start.getDate() - (props.weeks * 7 - 1))
  start.setDate(start.getDate() - start.getDay())

  const days: Array<Cell | null> = []
  const total = Math.floor((today.getTime() - start.getTime()) / 86_400_000) + 1
  for (let index = 0; index < total; index += 1) {
    const date = new Date(start)
    date.setDate(start.getDate() + index)
    if (date > today) break
    const key = isoDate(date)
    const count = map.get(key) ?? 0
    days.push({ date: key, count, level: levelOf(count) })
  }

  const result: Array<Array<Cell | null>> = []
  for (let index = 0; index < days.length; index += 7) {
    const week: Array<Cell | null> = days.slice(index, index + 7)
    while (week.length < 7) week.push(null)
    result.push(week)
  }
  return result
})

/** 每列顶部标出该周所属月份，只在月份变化时显示标签。 */
const monthLabels = computed(() => {
  let previous = -1
  return columns.value.map((week) => {
    const first = week.find((cell) => cell !== null) ?? null
    if (!first) return ''
    const month = new Date(`${first.date}T00:00:00`).getMonth()
    if (month === previous) return ''
    previous = month
    return MONTHS[month] ?? ''
  })
})

const total = computed(() => props.cells.reduce((sum, cell) => sum + cell.count, 0))
const activeDays = computed(() => props.cells.filter((cell) => cell.count > 0).length)

function cellClass(cell: Cell | null) {
  if (props.loading) return 'is-skeleton'
  if (!cell) return 'is-empty'
  return `is-level-${cell.level}`
}
</script>

<template>
  <div class="heatmap">
    <div class="heatmap__months">
      <span v-for="(label, index) in monthLabels" :key="index" class="heatmap__month">
        {{ label }}
      </span>
    </div>

    <div class="heatmap__main">
      <div class="heatmap__weekdays">
        <span v-for="row in 7" :key="row" class="heatmap__weekday">
          {{ row === 2 ? '一' : row === 4 ? '三' : row === 6 ? '五' : '' }}
        </span>
      </div>

      <div class="heatmap__grid">
        <div v-for="(week, weekIndex) in columns" :key="weekIndex" class="heatmap__col">
          <span
            v-for="(cell, cellIndex) in week"
            :key="cellIndex"
            class="heatmap__cell"
            :class="cellClass(cell)"
            :title="loading || !cell ? '' : `${cell.date} · ${cell.count} 次`"
          />
        </div>
      </div>
    </div>

    <footer class="heatmap__foot">
      <template v-if="loading">
        <span class="heatmap__skeleton-line" />
        <span class="heatmap__skeleton-line is-short" />
      </template>
      <template v-else>
        <span>{{ total }} 次提交 · {{ activeDays }} 天有活动</span>
        <span class="heatmap__legend">
          少
          <span
            v-for="level in [0, 1, 2, 3, 4]"
            :key="level"
            class="heatmap__cell is-legend"
            :class="`is-level-${level}`"
            :title="LEGEND_TIPS[level]"
          />
          多
        </span>
      </template>
    </footer>
  </div>
</template>

<style scoped>
/* 固定尺寸：11px 格子 + 3px 间距，52 周 = 725px，高度由 7 行决定 */
.heatmap {
  --cell: 11px;
  --gap: 3px;
  /* 贡献色阶：白 → 浅灰 → 灰 → 深灰 → 黑 */
  --heat-0: #f6f7f9;
  --heat-1: #dcdfe4;
  --heat-2: #b4b9c0;
  --heat-3: #6f757e;
  --heat-4: #14161a;

  display: flex;
  flex-direction: column;
  gap: 4px;
  flex-shrink: 0;
}

:root[data-theme='dark'] .heatmap {
  --heat-0: #242931;
  --heat-1: #3a424e;
  --heat-2: #616a77;
  --heat-3: #9aa3af;
  --heat-4: #e8eaee;
}

.heatmap__months {
  display: flex;
  gap: var(--gap);
  margin-left: calc(12px + 4px);
}

.heatmap__month {
  flex: 0 0 var(--cell);
  width: var(--cell);
  color: var(--text-subtle);
  font-size: 9px;
  line-height: 1.2;
  white-space: nowrap;
}

.heatmap__main {
  display: flex;
  gap: 4px;
}

.heatmap__weekdays {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  flex-shrink: 0;
  width: 12px;
}

.heatmap__weekday {
  height: var(--cell);
  color: var(--text-subtle);
  font-size: 9px;
  line-height: var(--cell);
}

.heatmap__grid {
  display: flex;
  flex-shrink: 0;
  gap: var(--gap);
}

.heatmap__col {
  display: flex;
  flex-direction: column;
  gap: var(--gap);
}

.heatmap__cell {
  width: var(--cell);
  height: var(--cell);
  border-radius: 2px;
  background: var(--heat-0);
}

.heatmap__cell.is-empty {
  background: transparent;
}

.heatmap__cell.is-skeleton {
  background: var(--surface-hover);
}

.heatmap__skeleton-line {
  width: 132px;
  height: 12px;
  border-radius: 3px;
  background: var(--surface-hover);
}

.heatmap__skeleton-line.is-short {
  width: 64px;
}

.heatmap__cell.is-level-0 {
  background: var(--heat-0);
}

.heatmap__cell.is-level-1 {
  background: var(--heat-1);
}

.heatmap__cell.is-level-2 {
  background: var(--heat-2);
}

.heatmap__cell.is-level-3 {
  background: var(--heat-3);
}

.heatmap__cell.is-level-4 {
  background: var(--heat-4);
}

.heatmap__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--text-subtle);
  font-size: 11px;
}

.heatmap__legend {
  display: flex;
  align-items: center;
  gap: 3px;
}

.heatmap__cell.is-legend {
  width: 9px;
  height: 9px;
}
</style>
