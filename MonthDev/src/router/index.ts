import { createRouter, createWebHistory, type RouteLocationNormalized } from 'vue-router'
import { readLastProjectId } from '../utils/lastProject'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: () => import('../views/WorkspaceLayout.vue'),
      children: [
        {
          // 项目页已退役：根路径直接进上次打开的项目（没记录就是内置自举项目）
          path: '',
          name: 'home',
          redirect: () => ({
            name: 'workbench',
            params: { projectId: readLastProjectId() },
          }),
        },
        {
          path: 'nav',
          name: 'nav',
          component: () => import('../views/NavView.vue'),
          meta: { fullBleed: true, title: '导航' },
        },
        {
          path: 'agents',
          name: 'agents',
          component: () => import('../views/AgentsView.vue'),
          meta: { fullBleed: true, title: 'Agent' },
        },
        {
          path: 'database',
          name: 'database',
          component: () => import('../views/DatabaseView.vue'),
          meta: { fullBleed: true, title: '数据库' },
        },
        {
          // 文档页已退役：文档只在工作台的「文档」tab 里（项目文档 / 用户文档两块）
          path: 'docs',
          name: 'docs',
          redirect: () => ({
            name: 'workbench',
            params: { projectId: readLastProjectId() },
            query: { section: 'docs' },
          }),
        },
        {
          path: 'gitea',
          redirect: '/gitea/overview',
        },
        {
          path: 'gitea/:section(overview|repos|orgs|search|notifications)/:owner?/:repo?',
          name: 'gitea',
          component: () => import('../views/GiteaView.vue'),
          meta: { fullBleed: true, title: 'Gitea' },
        },
        {
          path: 'terminal',
          name: 'terminal',
          component: () => import('../views/TerminalPageView.vue'),
          meta: { fullBleed: true, title: '终端' },
        },
      ],
    },
    {
      path: '/workbench/:projectId?',
      name: 'workbench',
      component: () => import('../views/WorkBenchView.vue'),
    },
  ],
})

/** 工作台按 query.section 区分模块标题（与顶栏项目模块 tab 一致） */
const WORKBENCH_SECTION_TITLES: Record<string, string> = {
  code: '代码',
  docs: '文档',
  tests: '测试',
  terminal: '终端',
}

/** 页面标题体系：xx-MonthDev */
function pageTitle(to: RouteLocationNormalized): string {
  if (to.name === 'workbench') {
    const section = typeof to.query.section === 'string' ? to.query.section : ''
    return WORKBENCH_SECTION_TITLES[section] ?? WORKBENCH_SECTION_TITLES.code
  }
  return typeof to.meta.title === 'string' ? to.meta.title : ''
}

router.afterEach((to) => {
  const title = pageTitle(to)
  document.title = title ? `${title}-MonthDev` : 'MonthDev'
})

export default router
