<template>
  <section class="source-discovery" aria-label="自动查找片源">
    <div class="discovery-toolbar">
      <el-button
        type="primary"
        :icon="Search"
        :loading="busy"
        :disabled="disabled"
        @click="discover"
        >自动查找片源</el-button
      >
      <span class="discovery-hint" role="status">{{
        busy
          ? '正在搜索、核对作品并保存分集…'
          : `个人片源库 · 已保存 ${result?.sources.length || 0} 条线路`
      }}</span>
    </div>
    <p v-if="result?.sources.length" class="discovery-hint">
      站内播放 {{ inlineCount }} 条 · 外部平台入口 {{ result.sources.length - inlineCount }} 条
    </p>
    <p v-if="result?.checkedAt && !inlineCount" class="discovery-hint">
      尚未找到可在本站播放的视频线路；平台入口需要前往对应网站观看。
    </p>
    <p v-if="error" class="discovery-error" role="alert">{{ error }}</p>
    <p
      v-if="result?.checks.some((check) => check.state === 'unavailable')"
      class="discovery-error"
      role="alert"
    >
      部分来源暂不可用，已保存的片源保留；可展开来源说明或稍后重新查找。
    </p>
    <p v-if="result?.checkedAt" class="discovery-hint">
      上次查找：{{ new Date(result.checkedAt).toLocaleString('zh-CN') }}
    </p>
    <details v-if="result?.checks.length">
      <summary>检索结果与来源</summary>
      <ul class="discovery-checks">
        <li v-for="check in result?.checks" :key="check.id">
          <strong>{{ check.label }}</strong
          ><span :class="{ 'discovery-error': check.state === 'unavailable' }">{{
            check.message
          }}</span>
        </li>
      </ul>
      <p class="discovery-hint">
        视频线路来自公开采集接口；另检索豆瓣观看入口、Apple
        官方商店及本地平台资料。外部平台入口可能需要会员、购买或特定地区。
      </p>
    </details>
    <p v-if="pending.length" class="discovery-hint">待确认匹配 · {{ pending.length }} 条</p>
    <div v-if="pending.length" class="discovery-candidates" tabindex="0" aria-label="待确认片源">
      <div v-for="candidate in pending" :key="candidate.id" class="discovery-candidate">
        <div>
          <strong>{{ candidate.title }}</strong>
          <p class="discovery-hint">
            {{ candidate.label }} · {{ candidate.year || '年份未知' }} · 第
            {{ candidate.season }} 季
          </p>
          <p class="discovery-hint">{{ candidate.reason }}</p>
        </div>
        <div class="candidate-actions">
          <el-tooltip content="查看来源作品" :trigger-keys="[]"
            ><el-button
              class="app-icon-button"
              :icon="TopRight"
              tag="a"
              :href="candidate.url"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="`查看${candidate.title}来源`"
          /></el-tooltip>
          <el-button :disabled="busy" @click="confirm(candidate.id)">确认加入</el-button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Search, TopRight } from '@element-plus/icons-vue';
import {
  confirmSeriesSource,
  discoverSeriesSources,
  fetchSeriesDiscovery,
  type SeriesDiscovery,
  type SeriesItem,
} from '@/api/series';
import { getErrorMessage } from '@/utils/errors';

const props = defineProps<{ item: SeriesItem; disabled: boolean }>();
const emit = defineEmits<{ saved: [] }>();
const result = ref<SeriesDiscovery | null>(null),
  busy = ref(false),
  error = ref('');
const pending = computed(
  () => result.value?.candidates.filter((candidate) => candidate.status === 'review') || [],
);
const inlineCount = computed(
  () =>
    result.value?.sources.filter((source) =>
      source.episodes.some((episode) => episode.type !== 'external' && episode.available !== false),
    ).length || 0,
);
let controller: AbortController | undefined;
async function run(action: 'load' | 'discover' | 'confirm', candidateId = '') {
  controller?.abort();
  const request = new AbortController();
  controller = request;
  busy.value = action !== 'load';
  error.value = '';
  try {
    const data =
      action === 'load'
        ? await fetchSeriesDiscovery(props.item.id, request.signal)
        : action === 'discover'
          ? await discoverSeriesSources(props.item, request.signal)
          : await confirmSeriesSource(props.item, candidateId, request.signal);
    if (request.signal.aborted) return;
    result.value = data;
    if (action !== 'load') emit('saved');
  } catch (cause) {
    if (!request.signal.aborted)
      error.value = getErrorMessage(cause, '片源暂时无法读取，可重新查找；已保存结果保留。');
  } finally {
    if (controller === request) busy.value = false;
  }
}
const discover = () => void run('discover');
const confirm = (id: string) => void run('confirm', id);
onMounted(() => void run('load'));
onBeforeUnmount(() => controller?.abort());
</script>

<style scoped>
.source-discovery {
  display: grid;
  gap: var(--app-space-2);
  padding-bottom: var(--app-space-3);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.discovery-toolbar,
.candidate-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--app-space-2);
}
.discovery-hint,
.discovery-checks {
  margin: 0;
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.discovery-error {
  margin: 0;
  color: var(--el-color-danger);
  font-size: var(--app-font-caption-size);
}
summary {
  cursor: pointer;
  font-size: var(--app-font-caption-size);
  color: var(--theme-text);
}
.discovery-checks {
  display: grid;
  gap: var(--app-space-2);
  padding: var(--app-space-3) 0;
  list-style: none;
}
.discovery-checks li {
  display: grid;
  gap: var(--app-space-1);
}
.discovery-checks strong {
  color: var(--theme-text);
  font-weight: 500;
}
.discovery-candidate {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--app-space-2);
  padding: var(--app-space-3) 0;
}
.discovery-candidates {
  max-height: 180px;
  overflow: auto;
  overscroll-behavior: contain;
}
.discovery-candidate > div:first-child {
  flex: 1;
  min-width: min(180px, 100%);
  overflow-wrap: anywhere;
}
</style>
