import { BANNER_ITEM_KEYS, type BannerItemKey, type ToolBlockExpandMode } from '../../api/settings'
import {
  CHAT_FONT_SIZE_MAX,
  CHAT_FONT_SIZE_MIN,
  DEFAULT_IDE_PREFS,
  TOOL_BLOCK_EXPAND_OPTIONS,
  clampChatFontSize,
  useIdePrefsStore,
} from '../../stores/idePrefs'

/**
 * 设置项的字段 schema：每个字段自带标题/说明/控件类型/默认值/读写方式，
 * 由 SettingsField.vue 渲染成一行，SettingsPage.vue 按分组把它们排成一页。
 *
 * 目前登记的是界面偏好（idePrefs）的四个字段，key 与 UiPrefs 一一对应；
 * 后端表单类设置（连接列表、命令策略、文件守卫、模型参数）是「草稿 + 保存」的形态，
 * 仍由各自的 Section 组件承载。
 */

export type SettingsFieldId =
  | 'ide.showAgentTerminals'
  | 'ide.chatFontSize'
  | 'ide.toolBlockExpand'
  | 'ide.allowDocsAgentUserDocs'
  | 'ide.bannerHidden'

export type SettingsFieldValue = string | number | boolean | string[]

export interface SettingsSelectOption {
  value: string
  label: string
}

/** 七种控件类型（对齐 settings-panel-demo.html 的 renderControl，多一个 checklist 放多选） */
export type SettingsFieldControl =
  | { type: 'checkbox' }
  | { type: 'checklist'; options: SettingsSelectOption[] }
  | { type: 'number'; min?: number; max?: number; step?: number; unit?: string }
  | { type: 'text'; placeholder?: string }
  | { type: 'password'; placeholder?: string }
  | { type: 'textarea'; rows?: number; placeholder?: string }
  | { type: 'select'; options: SettingsSelectOption[] }

export interface SettingsFieldDef {
  id: SettingsFieldId
  title: string
  desc: string
  control: SettingsFieldControl
  /** 当前值（从所属 store 实时读，保证面板里改完立刻反映） */
  get: () => SettingsFieldValue
  set: (value: SettingsFieldValue) => void
  /** 默认值：用来判断「已修改」并支撑重置 */
  defaultValue: SettingsFieldValue
  isModified: () => boolean
  reset: () => void
}

/** 一个页面里的字段分组（对应 demo 的 section） */
export interface SettingsFieldsSection {
  title: string
  desc?: string
  fields: SettingsFieldId[]
}

const prefs = () => useIdePrefsStore()

const TOOL_BLOCK_OPTIONS: SettingsSelectOption[] = TOOL_BLOCK_EXPAND_OPTIONS.map((option) => ({
  value: option.value,
  label: option.label,
}))

/** 顶栏导航条的项（顺序必须与 AppHeader 一致）：key 与后端 BANNER_ITEM_KEYS 对应 */
const BANNER_ITEM_OPTIONS: SettingsSelectOption[] = [
  { value: 'nav', label: '导航' },
  { value: 'code', label: '代码' },
  { value: 'docs', label: '文档' },
  { value: 'tests', label: '测试' },
  { value: 'agents', label: 'Agent' },
  { value: 'terminal', label: '终端' },
  { value: 'database', label: '数据库' },
  { value: 'gitea', label: 'Gitea' },
]

export const SETTINGS_FIELDS: Record<SettingsFieldId, SettingsFieldDef> = {
  'ide.showAgentTerminals': {
    id: 'ide.showAgentTerminals',
    title: '控制台显示 Agent 终端',
    desc: '在控制台终端列表里显示 Agent 自动打开的终端；关掉后只列出你自己开的终端。',
    control: { type: 'checkbox' },
    get: () => prefs().prefs.showAgentTerminals,
    set: (value) => prefs().setPref('showAgentTerminals', Boolean(value)),
    defaultValue: DEFAULT_IDE_PREFS.showAgentTerminals,
    isModified: () => prefs().prefs.showAgentTerminals !== DEFAULT_IDE_PREFS.showAgentTerminals,
    reset: () => prefs().setPref('showAgentTerminals', DEFAULT_IDE_PREFS.showAgentTerminals),
  },

  'ide.chatFontSize': {
    id: 'ide.chatFontSize',
    title: '对话字号',
    desc: `AI 对话面板的正文与工具卡片字号（字体大小，像素，${CHAT_FONT_SIZE_MIN}–${CHAT_FONT_SIZE_MAX}）。`,
    control: {
      type: 'number',
      min: CHAT_FONT_SIZE_MIN,
      max: CHAT_FONT_SIZE_MAX,
      step: 1,
      unit: 'px',
    },
    get: () => prefs().prefs.chatFontSize,
    set: (value) => prefs().setPref('chatFontSize', clampChatFontSize(Number(value))),
    defaultValue: DEFAULT_IDE_PREFS.chatFontSize,
    isModified: () => prefs().prefs.chatFontSize !== DEFAULT_IDE_PREFS.chatFontSize,
    reset: () => prefs().setPref('chatFontSize', DEFAULT_IDE_PREFS.chatFontSize),
  },

  'ide.toolBlockExpand': {
    id: 'ide.toolBlockExpand',
    title: '工具卡片默认展开',
    desc: '新产生的工具卡片默认处于哪种展开状态。',
    control: { type: 'select', options: TOOL_BLOCK_OPTIONS },
    get: () => prefs().prefs.toolBlockExpand,
    set: (value) => prefs().setPref('toolBlockExpand', value as ToolBlockExpandMode),
    defaultValue: DEFAULT_IDE_PREFS.toolBlockExpand,
    isModified: () => prefs().prefs.toolBlockExpand !== DEFAULT_IDE_PREFS.toolBlockExpand,
    reset: () => prefs().setPref('toolBlockExpand', DEFAULT_IDE_PREFS.toolBlockExpand),
  },

  'ide.allowDocsAgentUserDocs': {
    id: 'ide.allowDocsAgentUserDocs',
    title: '允许四月访问用户文档',
    desc: '文档助手（四月）可以读写用户文档库（user-docs/ 前缀）。',
    control: { type: 'checkbox' },
    get: () => prefs().prefs.allowDocsAgentUserDocs,
    set: (value) => prefs().setPref('allowDocsAgentUserDocs', Boolean(value)),
    defaultValue: DEFAULT_IDE_PREFS.allowDocsAgentUserDocs,
    isModified: () =>
      prefs().prefs.allowDocsAgentUserDocs !== DEFAULT_IDE_PREFS.allowDocsAgentUserDocs,
    reset: () =>
      prefs().setPref('allowDocsAgentUserDocs', DEFAULT_IDE_PREFS.allowDocsAgentUserDocs),
  },

  /**
   * 顶栏导航条：存的是「隐藏项」，所以控件是勾选「显示哪些项」——
   * 勾选集合 = 全部项 − 隐藏项，set 时取反写回
   */
  'ide.bannerHidden': {
    id: 'ide.bannerHidden',
    title: '导航条显示的项',
    desc: '勾选要在顶栏导航条里保留的入口；取消勾选的入口会从导航条上隐藏（右侧的设置齿轮与主题开关不受影响）。',
    control: { type: 'checklist', options: BANNER_ITEM_OPTIONS },
    get: () =>
      BANNER_ITEM_OPTIONS.map((option) => option.value).filter(
        (value) => !prefs().prefs.bannerHidden.includes(value as BannerItemKey),
      ),
    set: (value) => {
      const shown = Array.isArray(value) ? value : [value]
      prefs().setPref(
        'bannerHidden',
        BANNER_ITEM_OPTIONS.map((option) => option.value)
          .filter((key) => !shown.includes(key))
          .filter((key): key is BannerItemKey =>
            BANNER_ITEM_KEYS.includes(key as BannerItemKey),
          ),
      )
    },
    // 默认全部显示 = 隐藏项为空
    defaultValue: [],
    isModified: () => prefs().prefs.bannerHidden.length > 0,
    reset: () => prefs().setPref('bannerHidden', []),
  },
}

/** 界面偏好页的字段分组（原 SettingsIdeSection 的三个分组，内容原样搬过来） */
export const IDE_PREF_SECTIONS: SettingsFieldsSection[] = [
  { title: '界面', fields: ['ide.showAgentTerminals'] },
  { title: '对话', fields: ['ide.chatFontSize', 'ide.toolBlockExpand'] },
  { title: '安全与规则', fields: ['ide.allowDocsAgentUserDocs'] },
]

/** 导航条页的字段分组：目前只有一项（勾选保留在顶栏的入口） */
export const BANNER_SECTIONS: SettingsFieldsSection[] = [
  { title: '导航条', fields: ['ide.bannerHidden'] },
]

export function findField(id: SettingsFieldId): SettingsFieldDef {
  return SETTINGS_FIELDS[id]
}
