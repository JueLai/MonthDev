<script setup lang="ts">
import { computed, ref } from 'vue'
import { tokenTrends, type TrendRange } from '../../mock/board'
import { formatTokens } from '../../utils/number'

const ranges: { value: TrendRange; label: string }[] = [
  { value: 'day', label: '日' },
  { value: 'week', label: '周' },
  { value: 'month', label: '月' },
  { value: 'year', label: '年' },
]

const range = ref<TrendRange>('week')
const hoverIndex = ref<number | null>(null)
const canvas = ref<HTMLElement | null>(null)

const active = computed(() => tokenTrends[range.value])
const points = computed(() => active.value.points)
const total = computed(() => points.value.reduce((sum, point) => sum + point.value, 0))
const maxValue = computed(() => Math.max(...points.value.map((point) => point.value)) * 1.18 || 1)

const coords = computed(() =>
  points.value.map((point, index) => ({
    x: points.value.length > 1 ? (index / (points.value.length - 1)) * 100 : 50,
    y: 100 - (point.value / maxValue.value) * 100,
  })),
)

const linePath = computed(() =>
  coords.value
    .map((coord, index) => `${index === 0 ? 'M' : 'L'}${coord.x.toFixed(2)},${coord.y.toFixed(2)}`)
    .join(' '),
)

const areaPath = computed(() => {
  if (!coords.value.length) return ''
  return `M0,100 ${coords.value
    .map((coord) => `L${coord.x.toFixed(2)},${coord.y.toFixed(2)}`)
    .join(' ')} L100,100 Z`
})

const yTicks = computed(() => [maxValue.value, maxValue.value / 2, 0])

const hover = computed(() => {
  if (hoverIndex.value === null) return null
  const point = points.value[hoverIndex.value]
  const coord = coords.value[hoverIndex.value]
  if (!point || !coord) return null
  return { point, coord }
})

const hoverLabel = computed(() => {
  if (!hover.value || hoverIndex.value === null) return ''
  if (hover.value.point.label) return hover.value.point.label
  const index = hoverIndex.value
  if (range.value === 'month') return `${index + 1} 日`
  if (range.value === 'year') return `${index + 1} 月`
  if (range.value === 'day') return `${String(index).padStart(2, '0')}:00`
  return `第 ${index + 1} 天`
})

const axisLabels = computed(() =>
  points.value.map((point, index) => ({
    key: `${index}-${point.label}`,
    label: point.label,
    x: coords.value[index].x,
  })),
)

function handleMove(event: MouseEvent) {
  if (!canvas.value) return
  const rect = canvas.value.getBoundingClientRect()
  const ratio = (event.clientX - rect.left) / rect.width
  const index = Math.round(ratio * (points.value.length - 1))
  hoverIndex.value = Math.min(points.value.length - 1, Math.max(0, index))
}
</script>

<template>
  <div class="trend">
    <div class="trend__head">
      <div class="trend__summary">
        <p class="trend__total">
          {{ formatTokens(total) }}<span class="trend__unit">tokens</span>
        </p>
        <p class="trend__meta">
          {{ active.periodLabel }}
          <span class="trend__delta" :class="{ 'is-down': active.delta < 0 }">
            {{ active.delta > 0 ? '+' : '' }}{{ active.delta }}%
          </span>
        </p>
      </div>

      <div class="segmented" role="group" aria-label="Token 统计时间范围">
        <button
          v-for="item in ranges"
          :key="item.value"
          type="button"
          class="segmented__item"
          :class="{ 'is-active': range === item.value }"
          :aria-pressed="range === item.value"
          @click="range = item.value"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div class="trend__body">
      <div class="trend__yaxis" aria-hidden="true">
        <span v-for="(tick, index) in yTicks" :key="index">{{ formatTokens(tick) }}</span>
      </div>

      <div
        ref="canvas"
        class="trend__canvas"
        @mousemove="handleMove"
        @mouseleave="hoverIndex = null"
      >
        <span
          v-for="index in yTicks.length"
          :key="`grid-${index}`"
          class="trend__grid"
          :style="{ top: `${((index - 1) / (yTicks.length - 1)) * 100}%` }"
        />

        <svg
          class="trend__svg"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          :aria-label="`Token 使用趋势，${active.periodLabel}共 ${formatTokens(total)} tokens`"
        >
          <path class="trend__area" :d="areaPath" />
          <path class="trend__line" :d="linePath" vector-effect="non-scaling-stroke" />
        </svg>

        <template v-if="hover">
          <span class="trend__guide" :style="{ left: `${hover.coord.x}%` }" />
          <span
            class="trend__dot"
            :style="{ left: `${hover.coord.x}%`, top: `${hover.coord.y}%` }"
          />
          <div
            class="trend__tooltip"
            :style="{
              left: `${Math.min(88, Math.max(12, hover.coord.x))}%`,
              top: `${hover.coord.y}%`,
            }"
          >
            <span class="trend__tooltip-label">{{ hoverLabel }}</span>
            <span class="trend__tooltip-value">{{ formatTokens(hover.point.value) }} tokens</span>
          </div>
        </template>
      </div>
    </div>

    <div class="trend__axis" aria-hidden="true">
      <span
        v-for="item in axisLabels"
        v-show="item.label"
        :key="item.key"
        class="trend__axis-label"
        :style="{
          left: `${item.x}%`,
          transform: item.x === 0 ? 'none' : item.x === 100 ? 'translateX(-100%)' : 'translateX(-50%)',
        }"
      >
        {{ item.label }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.trend {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

.trend__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.trend__summary {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.trend__total {
  margin: 0;
  color: var(--text);
  font-size: 18px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.01em;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.trend__unit {
  margin-left: 3px;
  color: var(--text-subtle);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: normal;
}

.trend__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
}

.trend__delta {
  color: var(--text);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.trend__delta.is-down {
  color: var(--danger);
}

.segmented {
  display: inline-flex;
  flex-shrink: 0;
  gap: 2px;
  padding: 2px;
  border-radius: 4px;
  background: var(--bg);
}

.segmented__item {
  height: 20px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 10px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.segmented__item:hover {
  color: var(--text);
}

.segmented__item.is-active {
  background: var(--surface-active);
  color: var(--text);
}

.segmented__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.trend__body {
  display: flex;
  flex: 1;
  gap: 8px;
  min-height: 50px;
}

.trend__yaxis {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  justify-content: space-between;
  width: 34px;
  color: var(--text-subtle);
  font-size: 10px;
  line-height: 1;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.trend__canvas {
  position: relative;
  flex: 1;
  min-width: 0;
  cursor: crosshair;
}

.trend__grid {
  position: absolute;
  right: 0;
  left: 0;
  height: 1px;
  background: var(--surface-hover);
}

.trend__svg {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.trend__area {
  fill: var(--accent);
  stroke: none;
}

.trend__line {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.trend__guide {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--border-strong);
  pointer-events: none;
}

.trend__dot {
  position: absolute;
  width: 7px;
  height: 7px;
  box-sizing: content-box;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--accent);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.trend__tooltip {
  position: absolute;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  transform: translate(-50%, calc(-100% - 10px));
  pointer-events: none;
  white-space: nowrap;
}

.trend__tooltip-label {
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.4;
}

.trend__tooltip-value {
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.trend__axis {
  position: relative;
  flex-shrink: 0;
  height: 14px;
  margin: 6px 0 0 42px;
}

.trend__axis-label {
  position: absolute;
  top: 0;
  color: var(--text-subtle);
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
}

@media (max-width: 720px) {
  .trend__total {
    font-size: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .segmented__item {
    transition: none;
  }
}
</style>
