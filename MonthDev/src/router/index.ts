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
          path: 'docs',
          name: 'docs',
          component: () => import('../views/DocsView.vue'),
          meta: { fullBleed: true },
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
