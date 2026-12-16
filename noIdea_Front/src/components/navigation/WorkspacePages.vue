<template>
  <div class="workspace">
    <nav ref="navigation" class="workspace-tabs" aria-label="已打开的页面">
      <RouterLink
        :to="tabs[0].fullPath"
        class="workspace-tab workspace-tab__link"
        :class="{ 'is-current': route.name === 'home' }"
      >
        {{ tabs[0].title }}
      </RouterLink>
      <div ref="scroller" class="workspace-tabs__scroller" @wheel="scrollTabs">
        <ul class="workspace-tabs__list">
          <li
            v-for="tab in toolTabs"
            :key="tab.name"
            class="workspace-tab"
            :class="{ 'is-current': route.name === tab.name }"
          >
            <RouterLink :to="tab.fullPath" class="workspace-tab__link" :title="tab.title">
              {{ tab.title }}
            </RouterLink>
            <ElTooltip
              :content="`关闭${tab.title}`"
              placement="bottom"
              :show-after="250"
              :trigger-keys="[]"
              :popper-options="viewportPopperOptions"
            >
              <ElButton
                class="app-icon-button workspace-tab__close"
                :icon="Close"
                :aria-label="`关闭${tab.title}`"
                :disabled="closing"
                @click="closeTab(tab, $event)"
              />
            </ElTooltip>
          </li>
        </ul>
      </div>
      <ElTooltip
        v-if="toolTabs.length"
        content="关闭全部标签并返回首页"
        placement="bottom"
        :show-after="250"
        :trigger-keys="[]"
        :popper-options="viewportPopperOptions"
      >
        <ElButton
          class="app-icon-button workspace-tab__close"
          :icon="CircleClose"
          aria-label="关闭全部标签"
          :disabled="closing"
          @click="closeAllTabs"
        />
      </ElTooltip>
    </nav>
    <div class="workspace-content">
      <RouterView v-slot="{ Component }">
        <KeepAlive :include="cachedViews">
          <component :is="Component" :key="route.name" />
        </KeepAlive>
      </RouterView>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  isNavigationFailure,
  NavigationFailureType,
  RouterLink,
  RouterView,
  useRoute,
  useRouter,
} from 'vue-router';
import { CircleClose, Close } from '@element-plus/icons-vue';
import { ElButton, ElTooltip } from 'element-plus';
import 'element-plus/es/components/button/style/css';
import 'element-plus/es/components/tooltip/style/css';
import type { CurrentUser } from '@/utils/auth';
import { showErrorMessage } from '@/utils/errors';
import { viewportPopperOptions } from '@/utils/ui';
import {
  readWorkspaceTabs,
  saveWorkspaceTabs,
  workspaceTabForRoute,
  type WorkspaceTab,
} from '@/utils/workspaceTabs';

const props = defineProps<{ user: CurrentUser }>();
const route = useRoute();
const router = useRouter();
const tabs = ref(readWorkspaceTabs(router, props.user));
const toolTabs = computed(() => tabs.value.slice(1));
const cachedViews = computed(() =>
  toolTabs.value.some(({ name }) => name === 'signPad') ? ['SignaturePage'] : [],
);
const navigation = ref<HTMLElement | null>(null);
const scroller = ref<HTMLElement | null>(null);
const closing = ref(false);
let resizeObserver: ResizeObserver | undefined;

watch(tabs, (list) => saveWorkspaceTabs(props.user.id, list), { flush: 'sync' });
watch(
  [() => route.fullPath, () => props.user],
  () => {
    const available = tabs.value.filter(({ fullPath }) =>
      workspaceTabForRoute(router.resolve(fullPath), props.user),
    );
    const tab = workspaceTabForRoute(route, props.user);
    if (tab) {
      const index = available.findIndex(({ name }) => name === tab.name);
      if (index === -1) available.push(tab);
      else available[index] = tab;
    }
    tabs.value = available;
  },
  { immediate: true },
);

async function navigateBeforeClosing(fullPath: string) {
  closing.value = true;
  try {
    const failure = await router.replace(fullPath);
    return !failure || isNavigationFailure(failure, NavigationFailureType.duplicated);
  } catch (error) {
    showErrorMessage(error, '切换页面失败，请重试');
    return false;
  } finally {
    closing.value = false;
  }
}

function updateTabsAfterClose(remaining: WorkspaceTab[], hadFocus: boolean) {
  tabs.value = remaining;
  if (hadFocus) {
    void nextTick(() => {
      if (document.activeElement === document.body)
        navigation.value
          ?.querySelector<HTMLElement>('[aria-current="page"]')
          ?.focus({ preventScroll: true });
    });
  }
}

async function closeTab(tab: WorkspaceTab, event: MouseEvent) {
  if (closing.value) return;
  const hadFocus = event.currentTarget === document.activeElement;
  if (route.name === tab.name) {
    const index = tabs.value.findIndex(({ name }) => name === tab.name);
    const nextTab = tabs.value[index + 1] ?? tabs.value[index - 1];
    if (!nextTab || !(await navigateBeforeClosing(nextTab.fullPath)) || route.name === tab.name)
      return;
  }
  updateTabsAfterClose(
    tabs.value.filter(({ name }) => name !== tab.name),
    hadFocus,
  );
}

async function closeAllTabs(event: MouseEvent) {
  if (closing.value || !toolTabs.value.length) return;
  const hadFocus = event.currentTarget === document.activeElement;
  if (!(await navigateBeforeClosing(tabs.value[0].fullPath)) || route.name !== 'home') return;
  updateTabsAfterClose(tabs.value.slice(0, 1), hadFocus);
}

function revealActiveTab() {
  const strip = scroller.value;
  const active = strip?.querySelector<HTMLElement>('.is-current');
  if (!strip?.clientWidth || !active) return;
  const viewport = strip.getBoundingClientRect();
  const tab = active.getBoundingClientRect();
  if (tab.left < viewport.left) strip.scrollLeft += tab.left - viewport.left;
  else if (tab.right > viewport.right) strip.scrollLeft += tab.right - viewport.right;
}

function scrollTabs(event: WheelEvent) {
  const strip = scroller.value;
  if (!strip || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  const previous = strip.scrollLeft;
  const units = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? strip.clientWidth : 1;
  strip.scrollLeft += event.deltaY * units;
  if (strip.scrollLeft !== previous) event.preventDefault();
}

watch(tabs, revealActiveTab, { flush: 'post' });
onMounted(() => {
  if (!scroller.value) return;
  resizeObserver = new ResizeObserver(revealActiveTab);
  resizeObserver.observe(scroller.value);
});
onBeforeUnmount(() => resizeObserver?.disconnect());
</script>

<style scoped>
.workspace {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
}
.workspace-content {
  --app-page-height: 100%;
  flex: 1;
  min-width: 0;
  min-height: 0;
}
.workspace-tabs {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--app-space-1);
  min-width: 0;
  padding: max(var(--app-space-1), env(safe-area-inset-top))
    max(var(--app-page-gutter-x), env(safe-area-inset-right)) var(--app-space-1)
    max(var(--app-page-gutter-x), env(safe-area-inset-left));
  border-bottom: 1px solid var(--el-border-color-light);
  background: var(--theme-surface);
}
:global(html[data-keyboard-open] .workspace-tabs) {
  display: none;
}
.workspace-tabs__scroller {
  flex: 1;
  min-width: 0;
  overflow: auto hidden;
  overscroll-behavior-inline: contain;
}
.workspace-tabs__list {
  display: flex;
  gap: var(--app-space-1);
  width: max-content;
  margin: 0;
  padding: 0;
  list-style: none;
}
.workspace-tab {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  border-radius: var(--app-radius-control);
  color: var(--theme-muted);
}
.workspace-tab:hover {
  background: var(--el-fill-color-light);
  color: var(--theme-text);
}
.workspace-tab.is-current {
  background: var(--el-color-primary-light-9);
  color: var(--ui-accent-text);
}
.workspace-tab__link {
  display: flex;
  align-items: center;
  min-height: var(--app-button-height);
  padding: 0 var(--app-space-3);
  border-radius: var(--app-radius-control);
  color: inherit;
  font-size: var(--app-font-control-size);
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
}
li .workspace-tab__link {
  padding-inline-end: var(--app-space-1);
}
.workspace-tab__link:focus-visible,
.workspace-tab__close:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: -2px;
}
@media (max-height: 450px) {
  .workspace-tabs {
    padding-block: env(safe-area-inset-top) 0;
  }
}
</style>
