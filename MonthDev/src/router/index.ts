import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: () => import('../views/WorkspaceLayout.vue'),
      children: [
        {
          path: '',
          name: 'workspace',
          component: () => import('../views/WorkspaceView.vue'),
        },
        {
          path: 'board',
          name: 'board',
          component: () => import('../views/WorkBoardView.vue'),
          meta: { fullBleed: true },
        },
        {
          path: 'components',
          name: 'components',
          component: () => import('../views/ComponentsView.vue'),
        },
        {
          path: 'agents',
          name: 'agents',
          component: () => import('../views/AgentsView.vue'),
        },
        {
          path: 'docs',
          name: 'docs',
          component: () => import('../views/SectionPlaceholder.vue'),
          props: { title: '文档' },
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
        {
          path: 'settings',
          name: 'settings',
          component: () => import('../views/SectionPlaceholder.vue'),
          props: { title: '设置' },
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
