import { createRouter, createWebHistory } from 'vue-router';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'overview',
      component: () => import('../pages/OverviewPage.vue'),
    },
    {
      path: '/issues',
      name: 'issues',
      component: () => import('../pages/IssuesPage.vue'),
    },
    {
      path: '/releases',
      name: 'releases',
      component: () => import('../pages/ReleasesPage.vue'),
    },
    {
      path: '/testing',
      name: 'testing',
      component: () => import('../pages/TestingPage.vue'),
    },
  ],
});
