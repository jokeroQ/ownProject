import type { RouteLocationResolved, Router } from 'vue-router';
import type { CurrentUser } from './auth';
import { canViewPage } from './featureAccess';

export interface WorkspaceTab {
  name: string;
  title: string;
  fullPath: string;
}

type TabRoute = Pick<RouteLocationResolved, 'name' | 'path' | 'fullPath' | 'meta'>;
const storageKey = 'noidea.workspace-tabs';

export function workspaceTabForRoute(route: TabRoute, user: CurrentUser): WorkspaceTab | null {
  if (
    typeof route.name !== 'string' ||
    !route.meta.requiresAuth ||
    (route.meta.requiresAdmin && user.role !== 'admin') ||
    !canViewPage(route.path, user)
  ) {
    return null;
  }
  const title = route.meta.tabTitle ?? route.meta.title;
  return {
    name: route.name,
    title: typeof title === 'string' ? title : route.name,
    fullPath: route.fullPath,
  };
}

export function readWorkspaceTabs(router: Router, user: CurrentUser): WorkspaceTab[] {
  const home = workspaceTabForRoute(router.resolve({ name: 'home' }), user)!;
  const tabs = new Map([[home.name, home]]);
  try {
    const stored = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
    if (stored?.userId === user.id && Array.isArray(stored.paths)) {
      for (const path of stored.paths) {
        if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) continue;
        const tab = workspaceTabForRoute(router.resolve(path), user);
        if (tab) tabs.set(tab.name, tab);
      }
    }
  } catch {
    // Tabs still work when session storage is unavailable.
  }
  return [...tabs.values()];
}

export function saveWorkspaceTabs(userId: number | null, tabs: WorkspaceTab[] = []) {
  try {
    if (userId === null) sessionStorage.removeItem(storageKey);
    else
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ userId, paths: tabs.map((tab) => tab.fullPath) }),
      );
  } catch {
    // The active window keeps its tabs even if the browser cannot persist them.
  }
}
