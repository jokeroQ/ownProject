<template>
  <span ref="host" class="series-poster">
    <img
      v-if="displayUrl && !failed"
      :src="displayUrl"
      :alt="title"
      :loading="eager ? 'eager' : 'lazy'"
      decoding="async"
      referrerpolicy="no-referrer"
      @error="imageFailed"
    />
    <span v-else class="poster-fallback"
      ><span role="img" :aria-label="`${title}：${placeholder}`">{{
        Array.from(title)[0] || '剧'
      }}</span
      ><small aria-hidden="true">{{ placeholder }}</small
      ><el-tooltip v-if="failed && retryable" :content="`重新加载${noun}`" :trigger-keys="[]"
        ><el-button
          class="app-icon-button"
          :icon="Refresh"
          :aria-label="`重新加载${noun}`"
          @click.stop="retry" /></el-tooltip
    ></span>
  </span>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Refresh } from '@element-plus/icons-vue';
import { seriesPosters } from '@/api/seriesPoster';
const props = defineProps<{
  src: string;
  title: string;
  retryable?: boolean;
  eager?: boolean;
  kind?: 'book';
}>();
const noun = computed(() => (props.kind === 'book' ? '封面' : '海报'));
const failed = ref(false);
const placeholder = computed(() =>
  !props.src ? `暂无${noun.value}` : failed.value ? `${noun.value}暂不可用` : `${noun.value}加载中`,
);
const host = ref<HTMLElement | null>(null),
  displayUrl = ref('');
let observer: IntersectionObserver | undefined,
  controller: AbortController | undefined,
  objectUrl = '',
  visible = false;
function clear() {
  controller?.abort();
  controller = undefined;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = '';
  displayUrl.value = '';
}
async function load(retry = false) {
  if (
    !props.src ||
    !visible ||
    displayUrl.value ||
    failed.value ||
    (controller && !controller.signal.aborted)
  )
    return;
  const request = new AbortController();
  controller = request;
  const proxy = /^https:\/\/(?:img[1239]\.doubanio\.com|lain\.bgm\.tv|static\.tvmaze\.com)\//.test(
    props.src,
  );
  if (!proxy) {
    displayUrl.value = props.src;
    observer?.disconnect();
    return;
  }
  try {
    const blob = await seriesPosters.load(props.src, request.signal, retry);
    if (!request.signal.aborted) {
      objectUrl = URL.createObjectURL(blob);
      displayUrl.value = objectUrl;
      observer?.disconnect();
    }
  } catch {
    if (!request.signal.aborted) {
      failed.value = true;
      observer?.disconnect();
    }
  }
}
function imageFailed() {
  seriesPosters.forget(props.src);
  clear();
  failed.value = true;
  observer?.disconnect();
}
function retry() {
  clear();
  failed.value = false;
  visible = true;
  void load(true);
}
function observe() {
  observer?.disconnect();
  clear();
  failed.value = false;
  visible = false;
  if (!host.value) return;
  if (props.eager || !('IntersectionObserver' in window)) {
    visible = true;
    void load();
    return;
  }
  observer = new IntersectionObserver(
    (entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) void load();
      else if (!displayUrl.value) controller?.abort();
    },
    { root: host.value.closest('.series-page'), rootMargin: '120px 0px' },
  );
  if (host.value) observer.observe(host.value);
}
watch(() => props.src, observe);
onMounted(observe);
onBeforeUnmount(() => {
  observer?.disconnect();
  clear();
});
</script>
<style scoped>
.series-poster {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  background: var(--el-fill-color-light);
}
img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.poster-fallback {
  display: flex;
  height: 100%;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 8px;
  color: var(--theme-muted);
  background: linear-gradient(145deg, var(--el-color-primary-light-9), var(--el-fill-color-light));
}
.poster-fallback > span {
  font-size: 32px;
  font-weight: 700;
  opacity: 0.6;
}
small {
  font-size: var(--app-font-caption-size);
}
</style>
