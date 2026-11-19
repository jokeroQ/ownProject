import { watchEffect, type Directive, type WatchStopHandle } from 'vue';
import { featurePermission } from './featureAccess';
type AccessState = { stop?: WatchStopHandle; blocked: boolean; aria: string | null };
const states = new WeakMap<HTMLElement, AccessState>();
function apply(element: HTMLElement, key: string) {
  const state = states.get(element)!;
  const blocked = !featurePermission(key).edit;
  if (blocked && !state.blocked) state.aria = element.getAttribute('aria-disabled');
  element.inert = blocked;
  element.classList.toggle('app-edit-restricted', blocked);
  if (blocked) element.setAttribute('aria-disabled', 'true');
  else if (state.blocked) {
    if (state.aria === null) element.removeAttribute('aria-disabled');
    else element.setAttribute('aria-disabled', state.aria);
  }
  state.blocked = blocked;
}
// Apply only to write actions or editing regions; navigation, filters and reading remain usable.
export const editAccess: Directive<HTMLElement, string> = {
  mounted(element, binding) {
    const state: AccessState = { blocked: false, aria: null };
    states.set(element, state);
    state.stop = watchEffect(() => apply(element, binding.value));
  },
  updated(element, binding) {
    apply(element, binding.value);
  },
  unmounted(element) {
    states.get(element)?.stop?.();
    states.delete(element);
  },
};
