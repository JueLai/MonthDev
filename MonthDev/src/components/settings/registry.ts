import type { Component } from 'vue'
import { BANNER_SECTIONS, IDE_PREF_SECTIONS, type SettingsFieldsSection } from './fields'
import SettingsAgentsSection from './SettingsAgentsSection.vue'
import SettingsCommandPolicySection from './SettingsCommandPolicySection.vue'
import SettingsConnectionsSection from './SettingsConnectionsSection.vue'
import SettingsFileGuardSection from './SettingsFileGuardSection.vue'
import SettingsIdeSection from './SettingsIdeSection.vue'
import SettingsModelParamsSection from './SettingsModelParamsSection.vue'
import SettingsProjectConnections from './SettingsProjectConnections.vue'
import SettingsProjectOverrides from './SettingsProjectOverrides.vue'
import SettingsProjectBasic from './SettingsProjectBasic.vue'
import SettingsRulesSection from './SettingsRulesSection.vue'

/**
 * 设置面板唯一的页面清单：左树结构、页面标题/说明、每个作用域渲染哪个组件。
 *
 * 阶段 1 只登记了已有 Section 组件能承载的页面（现有组件原样嵌入，不改它们的内容与样式）；
 * 常用设置 / 编辑器（文本编辑器、外观）/ 工作台面板 / 项目基本信息等页面，
 * 要等字段 schema（阶段 2）与项目信息页（阶段 3）落地后再往这里加。
 */

/** global = 全局默认（对所有项目生效）；project = 工作区作用域（仅当前项目生效） */
export type SettingsScope = 'global' | 'project'

export type SettingsPageId =
  | 'ai.connections'
  | 'ai.model'
  | 'ai.agents'
  | 'security.policy'
  | 'security.fileguard'
  | 'security.rules'
  | 'workbench.interface'
  | 'workbench.banner'
  | 'project.basic'

/** 渲染上下文：Shell 按当前作用域与项目算好要给页面组件的 props */
export interface SettingsPageContext {
  projectId: string
  scope: SettingsScope
}

export interface SettingsPageTarget {
  /** schema 驱动的字段分组（fields.ts）：由 SettingsPage 渲染成分组 + 设置项列表 */
  fields?: SettingsFieldsSection[]
  /** 自定义逻辑区块（连接列表、规则编辑器、同步条…），渲染在字段之后 */
  component?: Component
  props?: (ctx: SettingsPageContext) => Record<string, unknown>
}

export interface SettingsPage {
  id: SettingsPageId
  title: string
  desc: string
  /** 标题与说明之外，搜索时还能命中的词 */
  keywords: string[]
  /** 两种作用域各自渲染什么；缺哪一边就是该作用域下不支持这个页面 */
  scopes: { global?: SettingsPageTarget; project?: SettingsPageTarget }
}

export interface SettingsTreeGroup {
  label: string
  pages: SettingsPageId[]
}

export const SETTINGS_TREE: SettingsTreeGroup[] = [
  { label: 'AI', pages: ['ai.connections', 'ai.model', 'ai.agents'] },
  { label: '安全与规则', pages: ['security.policy', 'security.fileguard', 'security.rules'] },
  { label: '工作台', pages: ['workbench.interface', 'workbench.banner'] },
  // 项目相关的页只在工作区作用域可用（需要当前项目 id）
  { label: '项目', pages: ['project.basic'] },
]

/** 只在工作区作用域可用的分组：全局作用域下整组置灰 */
export const PROJECT_GROUP_LABEL = '项目'

export const SETTINGS_PAGES: Record<SettingsPageId, SettingsPage> = {
  'ai.connections': {
    id: 'ai.connections',
    title: '连接与密钥',
    desc: '接入模型连接（Base URL / API Key / 模型 ID）。全局作用域改的是所有项目的默认值，工作区作用域只影响当前项目。',
    keywords: ['连接', '密钥', 'api key', 'base url', '模型', '接入', '默认连接', '绑定'],
    scopes: {
      global: { component: SettingsConnectionsSection },
      project: { component: SettingsProjectConnections },
    },
  },
  'ai.model': {
    id: 'ai.model',
    title: '模型参数',
    desc: '上下文长度、压缩阈值、温度、最大输出与思考模式等模型参数。',
    keywords: ['模型参数', '温度', 'temperature', 'top_p', '上下文', '压缩', '最大输出', '思考'],
    scopes: {
      global: { component: SettingsModelParamsSection },
      project: {
        component: SettingsProjectOverrides,
        props: (ctx) => ({ projectId: ctx.projectId, group: 'params' }),
      },
    },
  },
  'ai.agents': {
    id: 'ai.agents',
    title: 'Agent',
    desc: '内置与自定义 Agent 的定义、可用工具与治理策略。',
    keywords: ['agent', '智能体', '工具', '治理', '自定义'],
    scopes: {
      // 这些 Section 用「有没有 projectId」区分作用域，全局作用域下不能传 projectId
      global: { component: SettingsAgentsSection },
      project: {
        component: SettingsAgentsSection,
        props: (ctx) => ({ projectId: ctx.projectId }),
      },
    },
  },
  'security.policy': {
    id: 'security.policy',
    title: '命令策略',
    desc: 'Agent 执行终端命令的黑白名单：命中白名单直接放行，命中黑名单一律拦截。',
    keywords: ['命令', '策略', '白名单', '黑名单', 'command', '允许', '禁止'],
    scopes: {
      global: { component: SettingsCommandPolicySection },
      project: {
        component: SettingsCommandPolicySection,
        props: (ctx) => ({ projectId: ctx.projectId }),
      },
    },
  },
  'security.fileguard': {
    id: 'security.fileguard',
    title: '文件守卫',
    desc: '限制 Agent 读写的路径范围，防止改到不该改的文件。',
    keywords: ['文件', '守卫', '路径', '读写', '保护', 'file guard'],
    scopes: {
      global: { component: SettingsFileGuardSection },
      project: {
        component: SettingsFileGuardSection,
        props: (ctx) => ({ projectId: ctx.projectId }),
      },
    },
  },
  'security.rules': {
    id: 'security.rules',
    title: '规则',
    desc: '给 Agent 的项目规则与编码约定，按项目分别维护。',
    keywords: ['规则', 'rules', '约定', '提示词', '项目规则'],
    scopes: {
      global: {
        component: SettingsRulesSection,
        props: () => ({ showProjectSelect: true }),
      },
      project: {
        component: SettingsRulesSection,
        props: (ctx) => ({ projectId: ctx.projectId, showProjectSelect: false }),
      },
    },
  },
  'workbench.interface': {
    id: 'workbench.interface',
    title: '界面偏好',
    desc: '控制台的 Agent 终端显示、对话字号、工具卡片展开方式等界面习惯（全局生效，换项目不变）。',
    keywords: ['界面', '外观', '字号', '字体', '终端显示', '工具卡片', '展开'],
    scopes: {
      global: {
        fields: IDE_PREF_SECTIONS,
        component: SettingsIdeSection,
        props: () => ({ scope: 'global' }),
      },
      project: {
        fields: IDE_PREF_SECTIONS,
        component: SettingsIdeSection,
        props: () => ({ scope: 'project' }),
      },
    },
  },
  'workbench.banner': {
    id: 'workbench.banner',
    title: '导航条',
    desc: '控制顶栏导航条上显示哪些入口（全局生效，换项目不变）。',
    keywords: ['导航条', 'banner', '顶栏', '导航', '入口', '隐藏', '显示', '菜单'],
    scopes: {
      global: {
        fields: BANNER_SECTIONS,
        component: SettingsIdeSection,
        props: () => ({ scope: 'global' }),
      },
      project: {
        fields: BANNER_SECTIONS,
        component: SettingsIdeSection,
        props: () => ({ scope: 'project' }),
      },
    },
  },
  'project.basic': {
    id: 'project.basic',
    title: '项目基本信息',
    desc: '当前项目的名称、Logo 与描述（只对当前项目生效）。',
    keywords: ['项目', '名称', 'logo', '图标', '描述', '基本信息', 'project'],
    scopes: {
      project: {
        component: SettingsProjectBasic,
        props: (ctx) => ({ projectId: ctx.projectId }),
      },
    },
  },
}

export function findPage(id: SettingsPageId): SettingsPage {
  return SETTINGS_PAGES[id]
}

/** 页面所属分组名（给面包屑 / 入口徽标用） */
export function parentOf(id: SettingsPageId): string {
  return SETTINGS_TREE.find((group) => group.pages.includes(id))?.label ?? ''
}

/** 该作用域下这个页面能不能渲染 */
export function supportsScope(page: SettingsPage, scope: SettingsScope): boolean {
  return Boolean(page.scopes[scope])
}

/** 页面是否只在工作区作用域可用（左树里在全局作用域下置灰用） */
export function projectOnly(page: SettingsPage): boolean {
  return Boolean(page.scopes.project) && !page.scopes.global
}
