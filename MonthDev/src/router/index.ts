import { createRouter, createWebHistory } from 'vue-router'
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
          meta: { fullBleed: true },
        },
        {
          path: 'agents',
          name: 'agents',
          component: () => import('../views/AgentsView.vue'),
          meta: { fullBleed: true },
        },
        {
          path: 'database',
          name: 'database',
          component: () => import('../views/DatabaseView.vue'),
          meta: { fullBleed: true },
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
          meta: { fullBleed: true },
        },
        {
          path: 'terminal',
          name: 'terminal',
          component: () => import('../views/TerminalPageView.vue'),
          meta: { fullBleed: true },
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

export default router
