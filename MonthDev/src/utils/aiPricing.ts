/**
 * DeepSeek API 计价（元 / 百万 tokens）
 * 价格与峰谷规则参考：https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
 */

export interface DeepSeekRate {
  /** 输入：缓存命中 */
  cacheHit: number
  /** 输入：缓存未命中 */
  cacheMiss: number
  /** 输出 */
  output: number
}

export type DeepSeekModelKind = 'flash' | 'pro'
export type DeepSeekPeriod = 'peak' | 'offPeak'

const RATES: Record<DeepSeekModelKind, Record<DeepSeekPeriod, DeepSeekRate>> = {
  flash: {
    offPeak: { cacheHit: 0.02, cacheMiss: 1, output: 4 },
    peak: { cacheHit: 0.04, cacheMiss: 2, output: 8 },
  },
  pro: {
    offPeak: { cacheHit: 0.15, cacheMiss: 4.5, output: 13.5 },
    peak: { cacheHit: 0.3, cacheMiss: 9, output: 27 },
  },
}

/** 2026 年国务院公布的法定节假日（仅放假日；调休上班的周末按周末计，仍为空闲时段）。 */
const HOLIDAY_RANGES_2026: Array<[string, string]> = [
  ['2026-01-01', '2026-01-03'],
  ['2026-02-15', '2026-02-23'],
  ['2026-04-04', '2026-04-06'],
  ['2026-05-01', '2026-05-05'],
  ['2026-06-19', '2026-06-21'],
  ['2026-09-25', '2026-09-27'],
  ['2026-10-01', '2026-10-07'],
]

function expandRange(start: string, end: string): string[] {
  const dates: string[] = []
  const cursor = new Date(`${start}T00:00:00Z`)
  const last = new Date(`${end}T00:00:00Z`)
  while (cursor <= last) {
    dates.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return dates
}

const HOLIDAYS = new Set<string>(
  HOLIDAY_RANGES_2026.flatMap(([start, end]) => expandRange(start, end)),
)

function beijingParts(timestamp: number) {
  const date = new Date(timestamp + 8 * 60 * 60 * 1000)
  return {
    // 星期一为 1，星期日为 0
    weekday: date.getUTCDay(),
    minutes: date.getUTCHours() * 60 + date.getUTCMinutes(),
    day: date.toISOString().slice(0, 10),
  }
}

/** 北京时间周一至周五（不含法定节假日）9:00-12:00、14:00-18:00 为高峰时段，其余为空闲时段。 */
export function resolveDeepSeekPeriod(timestamp: number): DeepSeekPeriod {
  const { weekday, minutes, day } = beijingParts(timestamp)
  if (weekday === 0 || weekday === 6) return 'offPeak'
  if (HOLIDAYS.has(day)) return 'offPeak'
  const inMorning = minutes >= 9 * 60 && minutes < 12 * 60
  const inAfternoon = minutes >= 14 * 60 && minutes < 18 * 60
  return inMorning || inAfternoon ? 'peak' : 'offPeak'
}

/** 粗粒度按模型名判断档位：带 pro 的按 Pro 计价，其余按 Flash 计价。 */
export function resolveDeepSeekKind(modelName: string): DeepSeekModelKind {
  return /pro/i.test(modelName) ? 'pro' : 'flash'
}

export interface ChatUsageInput {
  inputTokens: number
  outputTokens: number
  cacheHitTokens: number
  cacheMissTokens: number
}

export interface ChatCostResult {
  kind: DeepSeekModelKind
  period: DeepSeekPeriod
  rate: DeepSeekRate
  cost: number
}

export function calculateDeepSeekCost(
  modelName: string,
  usage: ChatUsageInput,
  timestamp: number,
): ChatCostResult {
  const kind = resolveDeepSeekKind(modelName)
  const period = resolveDeepSeekPeriod(timestamp)
  const rate = RATES[kind][period]
  const cost =
    (usage.cacheHitTokens * rate.cacheHit +
      usage.cacheMissTokens * rate.cacheMiss +
      usage.outputTokens * rate.output) /
    1_000_000
  return { kind, period, rate, cost }
}
