export type TrendRange = 'year' | 'month' | 'week' | 'day'

export interface TrendPoint {
  label: string
  value: number
}

export interface TrendDataset {
  periodLabel: string
  delta: number
  points: TrendPoint[]
}

const million = (value: number) => Math.round(value * 1_000_000)

const monthValues = [
  0.82, 1.06, 0.94, 1.12, 1.21, 0.68, 0.61, 1.14, 1.26, 1.32,
  1.08, 0.96, 0.78, 0.72, 1.02, 1.18, 1.34, 1.22, 1.04, 0.88,
  0.74, 0.96, 1.16, 1.28, 1.12, 0.98, 0.86, 0.79,
]
const monthLabelIndices = [0, 4, 9, 14, 19, 24, 27]

const dayValues = [
  0.01, 0.01, 0, 0, 0.01, 0.02, 0.03, 0.05, 0.06, 0.07,
  0.06, 0.05, 0.04, 0.04, 0.05, 0.07, 0.06, 0.05, 0.04, 0.03,
  0.03, 0.02, 0.02, 0.01,
]
const dayLabelIndices = [0, 4, 8, 12, 16, 20, 23]

export const tokenTrends: Record<TrendRange, TrendDataset> = {
  year: {
    periodLabel: '2026 年累计',
    delta: 21.4,
    points: [
      { label: '1月', value: million(4.8) },
      { label: '', value: million(5.6) },
      { label: '3月', value: million(7.2) },
      { label: '', value: million(9.4) },
      { label: '5月', value: million(11.8) },
      { label: '', value: million(14.2) },
      { label: '7月', value: million(18.6) },
      { label: '', value: million(22.4) },
      { label: '9月', value: million(26.8) },
      { label: '', value: million(31.2) },
      { label: '11月', value: million(28.3) },
    ],
  },
  month: {
    periodLabel: '11 月累计',
    delta: 9.6,
    points: monthValues.map((value, index) => ({
      label: monthLabelIndices.includes(index) ? `${index + 1}` : '',
      value: million(value),
    })),
  },
  week: {
    periodLabel: '近 7 天累计',
    delta: 4.8,
    points: [
      { label: '日', value: million(0.88) },
      { label: '一', value: million(1.06) },
      { label: '二', value: million(1.14) },
      { label: '三', value: million(1.32) },
      { label: '四', value: million(1.4) },
      { label: '五', value: million(1.34) },
      { label: '六', value: million(0.79) },
    ],
  },
  day: {
    periodLabel: '今日累计',
    delta: -6.2,
    points: dayValues.map((value, index) => ({
      label: dayLabelIndices.includes(index) ? `${String(index).padStart(2, '0')}:00` : '',
      value: million(value),
    })),
  },
}

export const balance = {
  amount: 286.4,
  used: 213.6,
  quota: 500,
  todaySpend: 6.84,
  daysLeft: 35,
}

export const overview = {
  todayTokens: 830_000,
  todayDelta: -6.2,
  activeProjects: 4,
  newProjects: 1,
}

export interface RankItem {
  name: string
  value: number
}

export const agentRanking: RankItem[] = [
  { name: '代码审查 Agent', value: 4_280_000 },
  { name: '需求分析 Agent', value: 3_120_000 },
  { name: '文档助手', value: 2_050_000 },
  { name: '测试生成 Agent', value: 1_460_000 },
  { name: '数据清洗 Agent', value: 880_000 },
  { name: '接口联调 Agent', value: 640_000 },
  { name: '日志分析 Agent', value: 420_000 },
  { name: '周报生成助手', value: 310_000 },
]

export const projectRanking: RankItem[] = [
  { name: 'MonthDev', value: 5_620_000 },
  { name: 'DataPipeline', value: 4_100_000 },
  { name: 'DesignSystem', value: 2_840_000 },
  { name: 'DocsSite', value: 1_920_000 },
  { name: 'InfraOps', value: 1_100_000 },
  { name: 'DataService', value: 860_000 },
  { name: 'MobileApp', value: 620_000 },
  { name: 'MarketingSite', value: 450_000 },
]

export const toolRanking: RankItem[] = [
  { name: '文件读写', value: 3420 },
  { name: '终端命令', value: 2160 },
  { name: '网络搜索', value: 1580 },
  { name: '代码编辑', value: 1240 },
  { name: '图像生成', value: 420 },
  { name: '数据库查询', value: 380 },
  { name: '依赖安装', value: 260 },
  { name: '浏览器调试', value: 190 },
]

export interface ActiveProject {
  id: string
  name: string
  branch: string
  tokens: number
  progress: number
  updated: string
  trend: number[]
}

export const activeProjects: ActiveProject[] = [
  {
    id: 'monthdev',
    name: 'MonthDev',
    branch: 'main',
    tokens: 412_000,
    progress: 82,
    updated: '2 分钟前',
    trend: [38, 62, 45, 78, 56, 88, 72],
  },
  {
    id: 'datapipeline',
    name: 'DataPipeline',
    branch: 'feat/retry',
    tokens: 224_000,
    progress: 54,
    updated: '26 分钟前',
    trend: [55, 40, 68, 52, 74, 60, 46],
  },
  {
    id: 'designsystem',
    name: 'DesignSystem',
    branch: 'release/2.4',
    tokens: 118_000,
    progress: 37,
    updated: '1 小时前',
    trend: [30, 45, 38, 60, 42, 55, 35],
  },
  {
    id: 'docssite',
    name: 'DocsSite',
    branch: 'main',
    tokens: 76_000,
    progress: 21,
    updated: '3 小时前',
    trend: [20, 34, 28, 42, 30, 38, 24],
  },
]

export type InboxKind = 'mention' | 'todo' | 'comment'

export interface InboxItem {
  id: number
  kind: InboxKind
  title: string
  source: string
  time: string
  unread: boolean
}

export const inboxItems: InboxItem[] = [
  {
    id: 1,
    kind: 'mention',
    title: '@你 请在评审中确认 Token 预算方案',
    source: 'Agent 平台',
    time: '8 分钟前',
    unread: true,
  },
  {
    id: 2,
    kind: 'todo',
    title: '任务「补充 Token 统计接口」今日到期',
    source: '系统提醒',
    time: '32 分钟前',
    unread: true,
  },
  {
    id: 3,
    kind: 'comment',
    title: '林可评论了项目文档「接入说明」',
    source: '文档',
    time: '1 小时前',
    unread: true,
  },
  {
    id: 4,
    kind: 'mention',
    title: '@你 帮忙看下 DataPipeline 的失败重试日志',
    source: '消息',
    time: '3 小时前',
    unread: true,
  },
  {
    id: 5,
    kind: 'todo',
    title: '本周周报还未提交',
    source: '系统提醒',
    time: '昨天',
    unread: false,
  },
]

export type TaskPriority = 'high' | 'medium' | 'low'

export interface BoardTask {
  id: number
  title: string
  project: string
  due: string
  priority: TaskPriority
  overdue: boolean
  done: boolean
}

export const boardTasks: BoardTask[] = [
  {
    id: 1,
    title: '补充 Token 统计接口的分页逻辑',
    project: 'MonthDev',
    due: '今天',
    priority: 'high',
    overdue: false,
    done: false,
  },
  {
    id: 2,
    title: '修复文件树拖拽后排序错乱',
    project: 'MonthDev',
    due: '11-27',
    priority: 'high',
    overdue: true,
    done: false,
  },
  {
    id: 3,
    title: '更新 UI 组件文档',
    project: 'DesignSystem',
    due: '明天',
    priority: 'medium',
    overdue: false,
    done: false,
  },
  {
    id: 4,
    title: '复盘代码审查 Agent 的误报',
    project: 'Agent 平台',
    due: '11-27',
    priority: 'medium',
    overdue: true,
    done: false,
  },
  {
    id: 5,
    title: '接入新的用量告警阈值',
    project: 'InfraOps',
    due: '12-02',
    priority: 'low',
    overdue: false,
    done: false,
  },
  {
    id: 6,
    title: '整理数据管道重试策略',
    project: 'DataPipeline',
    due: '12-04',
    priority: 'low',
    overdue: false,
    done: true,
  },
  {
    id: 7,
    title: '清理未使用的依赖',
    project: 'MonthDev',
    due: '12-05',
    priority: 'low',
    overdue: false,
    done: true,
  },
]

export interface ChatMessage {
  id: number
  role: 'user' | 'assistant'
  content: string
}

export const seedMessages: ChatMessage[] = [
  {
    id: 1,
    role: 'assistant',
    content:
      '早上好，这是今天的工作概览。当前余额 ¥286.40，4 个项目处于活跃状态，5 项待办中有 2 项已逾期。需要我帮你梳理今天的优先事项吗？',
  },
  {
    id: 2,
    role: 'user',
    content: '帮我看看本周的 Token 消耗情况',
  },
  {
    id: 3,
    role: 'assistant',
    content:
      '近 7 天累计消耗 7.93M tokens，较上周上升 4.8%。周四达到峰值 1.40M，主要来自代码审查 Agent 的批量任务。要不要把峰值时段的任务拆成小批次执行？',
  },
  {
    id: 4,
    role: 'user',
    content: '今天先做什么？',
  },
  {
    id: 5,
    role: 'assistant',
    content:
      '建议先处理逾期的「修复文件树拖拽后排序错乱」，预计 40 分钟；随后补充 Token 统计接口的分页逻辑。需要我把这两项排进今天的任务顺序吗？',
  },
]
