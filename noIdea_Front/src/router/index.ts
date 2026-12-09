import {
  createRouter,
  createWebHistory,
  type RouteLocationRaw,
  type RouteRecordRaw,
} from 'vue-router';

import homeRoutes from './modules/home';
import { getToken, updateCurrentUser, type CurrentUser } from '@/utils/auth';
import apiClient from '@/api/apiClient';
import { canViewPage } from '@/utils/featureAccess';

const routes: Array<RouteRecordRaw> = [
  ...homeRoutes,
  {
    path: '/',
    name: 'login',
    component: () => import('../components/login/login.vue'),
  },
  {
    path: '/register',
    name: 'register',
    component: () => import('../components/login/register.vue'),
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

export function loginDestination(redirect: unknown): RouteLocationRaw {
  if (typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//')) {
    const target = router.resolve(redirect);
    if (target.meta.requiresAuth) return target.fullPath;
  }
  return { name: 'home' };
}

router.beforeEach(async (to) => {
  const needsCheck = to.meta.requiresAuth || (to.name === 'login' && getToken());
  let isLoggedIn = false;
  let currentUser: CurrentUser | null = null;
  if (needsCheck && getToken()) {
    const token = getToken()!;
    try {
      const response = await apiClient.get<{ user: CurrentUser }>('/users/me');
      if (token !== getToken()) return false;
      updateCurrentUser(response.data.user, token);
      currentUser = response.data.user;
      isLoggedIn = true;
    } catch {
      isLoggedIn = false;
    }
  }

  if (to.meta.requiresAuth && !isLoggedIn) {
    return {
      name: 'login',
      query: { redirect: to.fullPath },
    };
  }

  if (to.name === 'login' && isLoggedIn) {
    return loginDestination(to.query.redirect);
  }

  if (
    (to.meta.requiresAdmin && currentUser?.role !== 'admin') ||
    (isLoggedIn && !canViewPage(to.path, currentUser))
  ) {
    const category = typeof to.query.fromCategory === 'string' ? to.query.fromCategory : undefined;
    return { name: 'home', query: category ? { category } : undefined };
  }

  return true;
});

export default router;
