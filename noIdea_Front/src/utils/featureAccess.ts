import { computed, shallowRef } from 'vue';
import { getCurrentUser, type CurrentUser } from './auth';
export interface FeaturePermission {
  view: boolean;
  edit: boolean;
}
export type FeaturePermissions = Record<string, FeaturePermission>;
const pages: Record<string, string> = {
  '/home': 'home',
  '/chat': 'chat',
  '/flowchart': 'flowchart',
  '/map': 'map',
  '/signpad': 'signPad',
  '/dinner': 'dinner',
  '/test': 'test',
  '/series': 'series',
  '/todos': 'todos',
  '/memos': 'memos',
  '/reports': 'reports',
  '/questions': 'questions',
  '/translation': 'translation',
};
const user = shallowRef(getCurrentUser());
const sync = () => {
  user.value = getCurrentUser();
};
window.addEventListener('auth-changed', sync);
window.addEventListener('user-changed', sync);
window.addEventListener('storage', sync);
export const featureForPath = (path: string) =>
  pages[path.replace(/\/+$/, '').toLowerCase() || '/'];
export function featurePermission(
  key: string,
  current: CurrentUser | null = user.value,
): FeaturePermission {
  if (!current) return { view: false, edit: false };
  if (current.role === 'admin') return { view: true, edit: true };
  const saved = current.permissions?.[key];
  const view = key === 'home' || saved?.view !== false;
  return { view, edit: view && saved?.edit !== false };
}
export function canViewPage(path: string, current: CurrentUser | null = user.value) {
  const key = featureForPath(path);
  return !key || featurePermission(key, current).view;
}
export function useFeatureAccess(key: string) {
  return {
    canEdit: computed(() => featurePermission(key).edit),
    canView: computed(() => featurePermission(key).view),
  };
}
