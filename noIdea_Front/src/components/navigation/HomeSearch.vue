<template>
  <div ref="root" class="home-search">
    <el-popover
      :visible="isOpen"
      trigger="click"
      transition="none"
      role="listbox"
      aria-label="匹配页面"
      placement="bottom-start"
      :width="popoverWidth"
      :show-arrow="false"
      :offset="8"
      :popper-options="popperOptions"
      popper-class="home-search-popover"
    >
      <template #reference>
        <el-input
          ref="input"
          v-model="keyword"
          placeholder="搜索页面名称、简介或路径"
          aria-label="搜索页面"
          container-role="combobox"
          aria-autocomplete="list"
          :aria-expanded="isOpen"
          :aria-controls="isOpen ? 'home-search-results' : undefined"
          :aria-activedescendant="isOpen && activeIndex >= 0 ? optionId(activeIndex) : undefined"
          maxlength="120"
          clearable
          @focus="show"
          @click="show"
          @input="onInput"
          @clear="close"
          @keydown="onKeydown"
          @compositionstart="composing = true"
          @compositionend="onCompositionEnd"
        >
          <template #append
            ><el-tooltip content="搜索页面" :trigger-keys="[]"
              ><el-button
                class="app-icon-button"
                :icon="Search"
                aria-label="搜索"
                @click="focusSearch" /></el-tooltip
          ></template>
        </el-input>
      </template>
      <div ref="popup" class="home-search-results" :style="{ maxHeight: `${popoverHeight}px` }">
        <p class="home-search-summary" aria-live="polite">
          {{ matches.length ? `找到 ${matches.length} 个匹配页面` : '搜索结果' }}
        </p>
        <div
          v-if="matches.length"
          id="home-search-results"
          class="home-search-list"
          @mousedown.prevent
        >
          <a
            v-for="(item, index) in matches"
            :id="optionId(index)"
            :key="item.id"
            class="home-search-option"
            :class="{ 'is-active': index === activeIndex }"
            :href="destination(item)"
            :target="item.internal ? undefined : '_blank'"
            rel="noopener noreferrer"
            role="option"
            :aria-selected="index === activeIndex"
            tabindex="-1"
            :data-search-result="item.id"
            @pointermove="activeIndex = index"
            @click="select($event, item)"
          >
            <BookmarkIcon :icon="item.icon" :title="item.title" />
            <span class="home-search-details">
              <span class="home-search-title">{{ item.title }}</span>
              <span v-if="item.description" class="home-search-description">{{
                item.description
              }}</span>
              <span class="home-search-meta"
                >{{ item.category
                }}<template v-if="item.routeTitle && item.routeTitle !== item.title">
                  · {{ item.routeTitle }}</template
                ><template v-if="!item.internal"> · 新窗口打开</template></span
              >
              <span class="home-search-path">{{ item.href }}</span>
            </span>
            <el-icon class="home-search-open-icon" aria-hidden="true"
              ><TopRight v-if="!item.internal" /><Right v-else
            /></el-icon>
          </a>
        </div>
        <div v-else id="home-search-results" class="home-search-empty" role="status">
          没有匹配的页面，换个名称、简介关键词或路径试试。
        </div>
        <p class="home-search-hint">搜索全部分类与站内功能 · ↑↓ 选择，Enter 打开，Esc 收起</p>
      </div>
    </el-popover>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { InputInstance } from 'element-plus';
import { Right, Search, TopRight } from '@element-plus/icons-vue';
import BookmarkIcon from '@/components/label/BookmarkIcon.vue';
import type { Menu } from '@/utils/types';
import { searchPages, type PageSearchEntry } from '@/utils/pageSearch';
import { resolveBookmarkLink } from '@/utils/bookmarkMetadata';
import { canViewPage } from '@/utils/featureAccess';

const props = defineProps<{ menus: Menu[]; isAdmin: boolean; activeCategory: string }>();
const router = useRouter();
const keyword = ref(''),
  visible = ref(false),
  activeIndex = ref(-1),
  composing = ref(false);
const root = ref<HTMLElement>(),
  popup = ref<HTMLElement>(),
  input = ref<InputInstance>();
const popoverWidth = ref(460),
  popoverHeight = ref(400);
const popperOptions = {
  strategy: 'fixed' as const,
  modifiers: [
    { name: 'preventOverflow', options: { padding: 12, rootBoundary: 'viewport' } },
    { name: 'flip', options: { padding: 12, fallbackPlacements: ['top-start', 'bottom-start'] } },
  ],
};
let observer: ResizeObserver | undefined;
const entries = computed<PageSearchEntry[]>(() => {
  const items: PageSearchEntry[] = [],
    bookmarked = new Set<string>();
  const origin = window.location.origin;
  for (const menu of props.menus)
    for (const bookmark of menu.menuLists) {
      const target = resolveBookmarkLink(bookmark.targetUrl, origin);
      if (!target) continue;
      const route = target.internal ? router.resolve(target.href) : undefined;
      if (route && !canViewPage(route.path)) continue;
      if (route?.meta.requiresAdmin && !props.isAdmin) continue;
      items.push({
        id: `bookmark-${bookmark.id}`,
        title: bookmark.title,
        routeTitle: typeof route?.meta.title === 'string' ? route.meta.title : '',
        description: bookmark.desc || '',
        category: menu.title,
        categoryId: String(menu.id),
        icon: bookmark.icon,
        ...target,
      });
      bookmarked.add(target.href);
    }
  for (const route of router.getRoutes()) {
    if (
      !route.meta.requiresAuth ||
      !route.meta.title ||
      route.path === '/home' ||
      route.redirect ||
      /[:*]/.test(route.path) ||
      !canViewPage(route.path) ||
      (route.meta.requiresAdmin && !props.isAdmin) ||
      bookmarked.has(route.path)
    )
      continue;
    items.push({
      id: `route-${route.path}`,
      title: String(route.meta.title),
      routeTitle: '',
      description: '',
      category: '站内功能',
      href: route.path,
      internal: true,
    });
  }
  return items;
});
const matches = computed(() => searchPages(entries.value, keyword.value));
const isOpen = computed(() => visible.value && Boolean(keyword.value.trim()));
const optionId = (index: number) => `home-search-option-${index}`;
function measure() {
  if (!root.value) return;
  const rect = root.value.getBoundingClientRect(),
    viewport = window.visualViewport;
  const width = viewport?.width || window.innerWidth,
    height = viewport?.height || window.innerHeight;
  popoverWidth.value = Math.max(0, Math.min(Math.max(rect.width, 420), width - 24));
  // Keep the popover's own padding/border inside the usable side of the anchor.
  popoverHeight.value = Math.max(56, Math.min(420, Math.max(height - rect.bottom, rect.top) - 46));
}
function show() {
  if (!keyword.value.trim() || composing.value) return;
  measure();
  visible.value = true;
}
function close() {
  visible.value = false;
  activeIndex.value = -1;
}
function onInput(value: string) {
  activeIndex.value = -1;
  if (!value.trim()) close();
  else show();
}
function onCompositionEnd() {
  composing.value = false;
  void nextTick(() => onInput(keyword.value));
}
watch(matches, () => {
  activeIndex.value = -1;
});
watch(keyword, () => {
  if (!keyword.value.trim()) close();
});
function focusSearch() {
  input.value?.focus();
  show();
}
function destination(item: PageSearchEntry) {
  if (!item.internal) return item.href;
  const route = router.resolve(item.href);
  if (!route.matched.length) return item.href;
  return router.resolve({
    path: route.path,
    query: { ...route.query, fromCategory: item.categoryId || props.activeCategory || undefined },
    hash: route.hash,
  }).href;
}
function navigate(item: PageSearchEntry) {
  const href = destination(item);
  close();
  if (item.internal && router.resolve(item.href).matched.length) void router.push(href);
  else window.open(href, item.internal ? '_self' : '_blank', 'noopener,noreferrer');
}
function select(event: MouseEvent, item: PageSearchEntry) {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  close();
  if (item.internal && router.resolve(item.href).matched.length) {
    event.preventDefault();
    void router.push(destination(item));
  }
}
function onKeydown(event: Event | KeyboardEvent) {
  if (!(event instanceof KeyboardEvent)) return;
  if (event.isComposing || composing.value) return;
  if (event.key === 'Escape' || event.key === 'Tab') {
    close();
    if (event.key === 'Escape') event.preventDefault();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (visible.value && activeIndex.value >= 0 && matches.value[activeIndex.value])
      navigate(matches.value[activeIndex.value]);
    else show();
    return;
  }
  if (!['ArrowDown', 'ArrowUp'].includes(event.key) || !keyword.value.trim()) return;
  event.preventDefault();
  show();
  const count = matches.value.length;
  if (!count) return;
  activeIndex.value =
    activeIndex.value < 0
      ? event.key === 'ArrowDown'
        ? 0
        : count - 1
      : event.key === 'ArrowDown'
        ? (activeIndex.value + 1) % count
        : (activeIndex.value - 1 + count) % count;
  void nextTick(() =>
    document.getElementById(optionId(activeIndex.value))?.scrollIntoView({ block: 'nearest' }),
  );
}
function outside(event: Event) {
  const target = event.target;
  if (target instanceof Node && !root.value?.contains(target) && !popup.value?.contains(target))
    close();
}
onMounted(() => {
  measure();
  observer = new ResizeObserver(measure);
  if (root.value) observer.observe(root.value);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('focusin', outside);
  window.addEventListener('resize', measure);
  window.visualViewport?.addEventListener('resize', measure);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  document.removeEventListener('pointerdown', outside);
  document.removeEventListener('focusin', outside);
  window.removeEventListener('resize', measure);
  window.visualViewport?.removeEventListener('resize', measure);
});
</script>
<style scoped>
.home-search {
  min-width: 0;
}
.home-search :deep(.el-input) {
  width: 100%;
}
.home-search-results {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  color: var(--theme-text);
}
.home-search-summary,
.home-search-hint {
  flex-shrink: 0;
  margin: 0;
  padding: var(--app-space-2) var(--app-space-1);
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.home-search-summary {
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.home-search-hint {
  border-top: 1px solid var(--el-border-color-lighter);
}
.home-search-list {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-block: var(--app-space-1);
}
.home-search-option {
  display: flex;
  align-items: flex-start;
  gap: var(--app-space-3);
  padding: var(--app-space-3) var(--app-space-2);
  border-radius: var(--app-radius-control);
  color: var(--theme-text);
  text-decoration: none;
}
.home-search-option:hover,
.home-search-option.is-active {
  background: var(--el-fill-color-light);
}
.home-search-option:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: -2px;
}
.home-search-details {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--app-space-1);
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}
.home-search-title {
  font-size: var(--app-font-body-size);
  font-weight: 600;
  line-height: 1.6;
}
.home-search-description {
  color: var(--theme-text);
  font-size: var(--app-font-control-size);
  line-height: 1.65;
  white-space: pre-wrap;
}
.home-search-meta,
.home-search-path {
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  line-height: 1.6;
}
.home-search-open-icon {
  flex-shrink: 0;
  margin-top: var(--app-space-1);
  color: var(--theme-muted);
  font-size: var(--app-icon-size);
}
.home-search-empty {
  padding: var(--app-space-5) var(--app-space-2);
  color: var(--theme-muted);
  font-size: var(--app-font-body-size);
  line-height: 1.7;
}
</style>
