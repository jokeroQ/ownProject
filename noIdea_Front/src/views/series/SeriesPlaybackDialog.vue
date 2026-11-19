<template>
  <el-dialog
    :model-value="modelValue"
    title="选集播放"
    width="900"
    destroy-on-close
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <section v-if="item" class="playback" aria-label="分集播放工作区">
      <header class="playback-heading">
        <strong>{{ item.title }}</strong>
        <el-tooltip content="刷新最新片源" :trigger-keys="[]">
          <el-button
            class="app-icon-button"
            :icon="Refresh"
            aria-label="刷新最新片源"
            :disabled="loading"
            @click="load(true)"
          />
        </el-tooltip>
      </header>
      <SeriesSourceDiscovery
        v-if="modelValue"
        :key="item.id"
        :item="item"
        :disabled="loading"
        :searching="loading && finding"
        :result="discovery"
        @saved="acceptDiscovery"
      />
      <p v-if="feedback" class="playback-hint" role="status">{{ feedback }}</p>
      <p v-if="loading" class="playback-hint" role="status">
        {{ finding ? '正在匹配作品并查找可播放分集…' : '正在获取最新分集和播放入口…' }}
      </p>
      <div v-else-if="error" class="app-empty" role="alert">
        <p class="app-empty__title">片源暂时无法读取</p>
        <p class="app-empty__description">{{ error }}</p>
        <el-button @click="load(true)">重试</el-button>
      </div>
      <template v-else-if="result">
        <p v-for="notice in result.notices" :key="notice" class="playback-hint">{{ notice }}</p>
        <div v-if="!result.sources.length" class="app-empty">
          <p class="app-empty__title">
            {{ pendingCount ? '找到候选片源，尚未加载分集' : '暂未匹配到可播放分集' }}
          </p>
          <p class="app-empty__description">
            {{
              pendingCount
                ? '请核对上方作品版本并确认加入，也可重新查找。'
                : '已尝试查找当前接入的来源，可重新查找或前往原平台。'
            }}
          </p>
        </div>
        <template v-else>
          <form class="app-form" @submit.prevent>
            <div class="app-form-row">
              <label for="playback-source">播放线路</label>
              <el-select id="playback-source" v-model="sourceId" aria-label="播放线路">
                <el-option
                  v-for="source in result.sources"
                  :key="source.id"
                  :value="source.id"
                  :label="source.label"
                />
              </el-select>
            </div>
            <div v-if="seasons.length > 1" class="app-form-row">
              <label for="playback-season">季数</label>
              <el-select id="playback-season" v-model="season" aria-label="播放季数">
                <el-option
                  v-for="value in seasons"
                  :key="value"
                  :value="value"
                  :label="`第 ${value} 季`"
                />
              </el-select>
            </div>
          </form>
          <div v-if="active" class="playback-current">
            <SeriesVideoPlayer
              v-if="active.type !== 'external'"
              :key="`${sourceId}:${active.id}:${active.url}`"
              :episode="active"
            />
            <div v-else class="playback-external app-panel">
              <div>
                <strong>{{ active.title }}</strong>
                <p class="playback-hint">此集由来源平台播放。</p>
              </div>
              <el-button
                tag="a"
                type="primary"
                :href="active.url"
                target="_blank"
                rel="noopener noreferrer"
                >前往播放 <el-icon><TopRight /></el-icon
              ></el-button>
            </div>
            <p class="playback-hint">
              {{ active.title }}<span v-if="active.note"> · {{ active.note }}</span>
            </p>
            <p v-if="active.type === 'embed'" class="playback-hint">
              无法播放时可前往原平台查看；平台的登录、会员和地区要求仍适用。
            </p>
          </div>
          <p v-else-if="episodes.length" class="playback-hint">请选择要观看的分集。</p>
          <el-button
            v-if="source?.url && !episodes.length"
            tag="a"
            :href="source.url"
            target="_blank"
            rel="noopener noreferrer"
            >前往平台选集 <el-icon><TopRight /></el-icon
          ></el-button>
          <div v-if="episodes.length" class="episode-heading">
            <span>第 {{ season }} 季 · {{ episodes.length }} 集</span>
            <span v-if="latest">最近收录：{{ latest.title }}</span>
          </div>
          <div class="episode-grid" role="group" aria-label="选择分集" tabindex="0">
            <el-button
              v-for="episode in episodes"
              :key="episode.id"
              :type="active?.id === episode.id ? 'primary' : 'default'"
              :aria-pressed="active?.id === episode.id"
              :disabled="!isAvailable(episode)"
              :title="`${episode.title}${isAvailable(episode) ? '' : '（尚未上线或地址已过期，请刷新）'}`"
              @click="activeId = episode.id"
              >{{ episode.title }}</el-button
            >
          </div>
          <p v-if="!episodes.length" class="playback-hint">此线路暂无分集，可切换线路或刷新。</p>
          <p class="playback-hint">
            读取于 {{ formatDate(result.fetchedAt)
            }}<span v-if="source?.updatedAt"> · 片源更新于 {{ formatDate(source.updatedAt) }}</span>
          </p>
        </template>
      </template>
    </section>
    <template #footer>
      <el-button @click="$emit('update:modelValue', false)">关闭</el-button>
      <el-button v-if="item?.url" tag="a" :href="item.url" target="_blank" rel="noopener noreferrer"
        >前往{{ item.sourceLabel }} <el-icon><TopRight /></el-icon
      ></el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Refresh, TopRight } from '@element-plus/icons-vue';
import {
  fetchSeriesPlayback,
  fetchSeriesDiscovery,
  discoverSeriesSources,
  type SeriesEpisode,
  type SeriesDiscovery,
  type SeriesItem,
  type SeriesPlayback,
} from '@/api/series';
import { getErrorMessage } from '@/utils/errors';
import SeriesVideoPlayer from './SeriesVideoPlayer.vue';
import SeriesSourceDiscovery from './SeriesSourceDiscovery.vue';

const props = defineProps<{ modelValue: boolean; item: SeriesItem | null }>();
defineEmits<{ 'update:modelValue': [value: boolean] }>();
const result = ref<SeriesPlayback | null>(null),
  discovery = ref<SeriesDiscovery | null>(null),
  loading = ref(false),
  finding = ref(false),
  feedback = ref(''),
  error = ref('');
const pendingCount = computed(
  () =>
    discovery.value?.candidates.filter((candidate) => candidate.status === 'review').length || 0,
);
const sourceId = ref(''),
  season = ref(1),
  activeId = ref('');
const source = computed(() => result.value?.sources.find((source) => source.id === sourceId.value));
const seasons = computed(() => [
  ...new Set(source.value?.episodes.map((episode) => episode.season) || []),
]);
const episodes = computed(
  () => source.value?.episodes.filter((episode) => episode.season === season.value) || [],
);
const active = computed(() =>
  episodes.value.find((episode) => episode.id === activeId.value && isAvailable(episode)),
);
const latest = computed(() => episodes.value.filter(isAvailable).at(-1));
const formatDate = (value: string) => new Date(value).toLocaleString('zh-CN');
function isAvailable(episode: SeriesEpisode) {
  return (
    episode.available &&
    (!episode.availableAt || Date.parse(episode.availableAt) <= Date.now()) &&
    (!episode.expiresAt || Date.parse(episode.expiresAt) > Date.now() + 5000)
  );
}
let controller: AbortController | undefined;
function combineSources(base: SeriesPlayback, saved: SeriesDiscovery | null): SeriesPlayback {
  const sources = [
    ...new Map(
      [...base.sources, ...(saved?.sources || [])].map((source) => [source.id, source]),
    ).values(),
  ];
  sources.sort(
    (a, b) =>
      Number(b.episodes.some((episode) => episode.type !== 'external' && isAvailable(episode))) -
        Number(a.episodes.some((episode) => episode.type !== 'external' && isAvailable(episode))) ||
      b.episodes.length - a.episodes.length,
  );
  return {
    ...base,
    sources,
    notices: base.sources.length
      ? base.notices
      : sources.length || saved?.checkedAt
        ? []
        : base.notices,
  };
}
function showResult(data: SeriesPlayback) {
  result.value = data;
  sourceId.value = data.sources[0]?.id || '';
  season.value = data.sources[0]?.episodes[0]?.season || 1;
}
function acceptDiscovery(data: SeriesDiscovery) {
  if (!props.item || data.id !== props.item.id || !props.modelValue) return;
  discovery.value = data;
  feedback.value = '';
  const base = result.value || {
    id: data.id,
    sources: [],
    notices: [],
    fetchedAt: new Date().toISOString(),
  };
  showResult(combineSources(base, data));
  error.value = '';
}
watch(sourceId, () => {
  season.value = seasons.value[0] || 1;
  activeId.value = '';
});
watch(season, () => {
  activeId.value = '';
});
async function load(refresh = false) {
  controller?.abort();
  if (!props.modelValue || !props.item) return;
  const request = new AbortController();
  controller = request;
  loading.value = true;
  finding.value = false;
  feedback.value = '';
  error.value = '';
  result.value = null;
  activeId.value = '';
  try {
    const [playback, saved] = await Promise.allSettled([
      fetchSeriesPlayback(props.item, refresh, request.signal, true),
      fetchSeriesDiscovery(props.item.id, request.signal, true),
    ]);
    if (request.signal.aborted) return;
    discovery.value = saved.status === 'fulfilled' ? saved.value : null;
    const base =
      playback.status === 'fulfilled'
        ? playback.value
        : { id: props.item.id, sources: [], fetchedAt: new Date().toISOString(), notices: [] };
    let data = combineSources(base, discovery.value);
    if (
      !data.sources.some((source) =>
        source.episodes.some((episode) => episode.type !== 'external' && isAvailable(episode)),
      )
    ) {
      finding.value = true;
      try {
        const expiredSavedVideo = discovery.value?.sources.some((source) =>
          source.episodes.some((episode) => episode.type !== 'external'),
        );
        const found = await discoverSeriesSources(
          props.item,
          request.signal,
          refresh || Boolean(expiredSavedVideo),
          true,
        );
        if (request.signal.aborted) return;
        discovery.value = found;
        data = combineSources(base, found);
      } catch (cause) {
        if (request.signal.aborted) return;
        if (!data.sources.length) throw cause;
        feedback.value = getErrorMessage(cause, '自动查找暂不可用，已有线路保留。');
      }
    }
    if (request.signal.aborted) return;
    if (playback.status === 'rejected' && !data.sources.length) throw playback.reason;
    if (saved.status === 'rejected')
      feedback.value = '个人片源记录暂不可读取，当前展示其余查找结果。';
    showResult(data);
  } catch (cause) {
    if (!request.signal.aborted) error.value = getErrorMessage(cause, '请检查片源接口后重试');
  } finally {
    if (controller === request) {
      loading.value = false;
      finding.value = false;
    }
  }
}
watch(
  () => [props.modelValue, props.item?.id] as const,
  ([visible]) => {
    controller?.abort();
    result.value = null;
    discovery.value = null;
    feedback.value = '';
    activeId.value = '';
    if (visible) void load();
  },
  { immediate: true },
);
onBeforeUnmount(() => controller?.abort());
</script>

<style scoped>
.playback {
  display: flex;
  flex-direction: column;
  gap: var(--app-space-3);
  min-width: 0;
  color: var(--theme-text);
}
.playback-heading,
.episode-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--app-space-2);
}
.playback-heading strong {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.playback-hint,
.episode-heading {
  margin: 0;
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.playback-current {
  display: grid;
  gap: var(--app-space-2);
}
.playback-external {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--app-space-3);
  padding: var(--app-space-3);
}
.playback-external > div {
  flex: 1;
  min-width: min(160px, 100%);
}
.episode-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(120px, 100%), 1fr));
  gap: var(--app-space-2);
  max-height: 240px;
  overflow: auto;
  overscroll-behavior: contain;
}
.episode-grid .el-button {
  min-width: 0;
  margin: 0;
  overflow: hidden;
}
.episode-grid :deep(.el-button > span) {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
