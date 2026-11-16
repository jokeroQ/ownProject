<template>
  <div class="series-video">
    <div class="player-stage">
      <iframe
        v-if="episode.type === 'embed' && !failed"
        :key="episode.url"
        :src="episode.url"
        :title="episode.title"
        allow="fullscreen; picture-in-picture; encrypted-media"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        referrerpolicy="strict-origin-when-cross-origin"
        allowfullscreen
      />
      <video
        v-else-if="isDirect"
        ref="video"
        controls
        playsinline
        preload="metadata"
        :aria-label="episode.title"
        @error="fail"
        @loadedmetadata="applyDefaultRate"
        @pointerdown="beginHold"
        @pointerleave="leavePicture"
        @lostpointercapture="cancelHold"
        @pause="cancelHold"
        @ended="cancelHold"
        @click.capture="handleClick"
        @contextmenu="handleContextMenu"
      />
      <span v-if="boosted" class="player-speed-indicator" role="status">3× 播放中 · 松开恢复</span>
    </div>
    <div v-if="isDirect" class="player-toolbar app-toolbar">
      <form class="app-form player-rate-form" @submit.prevent>
        <div class="app-form-row">
          <label for="series-playback-rate">默认倍速</label>
          <el-select
            id="series-playback-rate"
            v-model="defaultRate"
            aria-label="默认播放速度"
            @change="changeDefaultRate"
          >
            <el-option v-for="speed in speeds" :key="speed" :value="speed" :label="`${speed}×`" />
          </el-select>
        </div>
      </form>
      <p class="player-hint">播放时长按画面临时3×，松开恢复</p>
    </div>
    <p v-else-if="episode.type === 'embed'" class="player-hint">
      此来源使用平台播放器，倍速请在平台控件中调整。
    </p>
    <p v-if="failed" class="video-feedback" role="alert">
      {{ failed }} 可刷新片源重试，或切换其他线路。
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type Hls from 'hls.js';
import type { SeriesEpisode } from '@/api/series';
import { getCurrentUser } from '@/utils/auth';

const props = defineProps<{ episode: SeriesEpisode }>();
const video = ref<HTMLVideoElement | null>(null);
const failed = ref('');
const isDirect = computed(() => ['mp4', 'hls'].includes(props.episode.type));
const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
// Capture the owner when mounting, so a delayed action in an old player cannot
// change the preference for another account after a sign-in change.
const preferenceKey = `series-playback-rate:${getCurrentUser()?.id || 'guest'}`;
function readDefaultRate() {
  try {
    const stored = Number(localStorage.getItem(preferenceKey));
    return speeds.includes(stored) ? stored : 1;
  } catch {
    return 1;
  }
}
const defaultRate = ref(readDefaultRate());
const boosted = ref(false);
let holdTimer: ReturnType<typeof setTimeout> | undefined;
let clickTimer: ReturnType<typeof setTimeout> | undefined;
let activePointer: number | null = null;
let downX = 0,
  downY = 0,
  previousRate = 1,
  suppressClick = false;
let hls: Hls | undefined;
let generation = 0;

function applyDefaultRate() {
  if (!video.value) return;
  video.value.defaultPlaybackRate = defaultRate.value;
  video.value.playbackRate = boosted.value ? 3 : defaultRate.value;
  video.value.preservesPitch = true;
}
function changeDefaultRate(value: number) {
  if (!speeds.includes(value)) return;
  cancelHold();
  defaultRate.value = value;
  applyDefaultRate();
  try {
    localStorage.setItem(preferenceKey, String(value));
  } catch {
    /* Playback still works when the browser cannot persist preferences. */
  }
}
function cancelHold() {
  if (holdTimer) clearTimeout(holdTimer);
  holdTimer = undefined;
  const pointer = activePointer;
  activePointer = null;
  if (boosted.value && video.value) video.value.playbackRate = previousRate;
  boosted.value = false;
  if (pointer !== null && video.value?.hasPointerCapture(pointer))
    video.value.releasePointerCapture(pointer);
}
function clearClickSuppression() {
  if (clickTimer) clearTimeout(clickTimer);
  clickTimer = undefined;
  suppressClick = false;
}
function beginHold(event: PointerEvent) {
  if (!event.isPrimary) {
    cancelHold();
    return;
  }
  const element = video.value;
  if (
    event.button !== 0 ||
    activePointer !== null ||
    !element ||
    element.paused ||
    element.ended ||
    element.readyState < 2 ||
    failed.value
  )
    return;
  const bounds = element.getBoundingClientRect();
  // Native controls are inside a browser-owned shadow tree. Leave their bottom
  // interaction area untouched, so seeking, volume and fullscreen keep working.
  if (event.clientY >= bounds.bottom - Math.min(56, bounds.height * 0.3)) return;
  clearClickSuppression();
  activePointer = event.pointerId;
  downX = event.clientX;
  downY = event.clientY;
  holdTimer = setTimeout(() => {
    holdTimer = undefined;
    if (
      activePointer !== event.pointerId ||
      !video.value ||
      element.paused ||
      element.ended ||
      document.hidden
    ) {
      cancelHold();
      return;
    }
    previousRate = element.playbackRate;
    boosted.value = true;
    suppressClick = true;
    element.playbackRate = 3;
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      /* The global release handlers also cover a pointer leaving the video. */
    }
  }, 400);
}
function movePointer(event: PointerEvent) {
  if (
    activePointer === event.pointerId &&
    Math.hypot(event.clientX - downX, event.clientY - downY) > 12
  )
    cancelHold();
}
function releasePointer(event: PointerEvent) {
  if (activePointer !== null && event.pointerId !== activePointer) return;
  cancelHold();
  // Ignore only the click generated by releasing this long press. A subsequent
  // ordinary click still retains the browser's normal play/pause behavior.
  if (suppressClick) clickTimer = setTimeout(clearClickSuppression, 250);
}
function leavePicture() {
  if (!boosted.value) cancelHold();
}
function handleClick(event: MouseEvent) {
  if (!suppressClick) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  clearClickSuppression();
}
function handleContextMenu(event: MouseEvent) {
  if (boosted.value || suppressClick) event.preventDefault();
}
function leavePage() {
  cancelHold();
  clearClickSuppression();
}
function stop() {
  leavePage();
  generation++;
  hls?.destroy();
  hls = undefined;
  if (video.value) {
    video.value.pause();
    video.value.removeAttribute('src');
    video.value.load();
  }
}
function fail() {
  cancelHold();
  failed.value = '视频暂时无法播放，请检查片源有效期、跨域设置及视频格式。';
}
async function load() {
  stop();
  failed.value = '';
  const element = video.value;
  if (!element || !['mp4', 'hls'].includes(props.episode.type)) return;
  const current = generation;
  applyDefaultRate();
  // Native HLS fetches also need CORS mode. Otherwise Chromium can treat a
  // cross-origin playlist as an opaque media response and block its parsing.
  // Ordinary MP4 keeps its existing no-CORS playback compatibility.
  if (props.episode.type === 'hls') element.crossOrigin = 'anonymous';
  else element.removeAttribute('crossorigin');
  if (props.episode.type === 'mp4') {
    element.src = props.episode.url;
    return;
  }
  try {
    const { default: HlsPlayer } = await import('hls.js');
    if (current !== generation) return;
    if (!HlsPlayer.isSupported()) {
      if (element.canPlayType('application/vnd.apple.mpegurl')) {
        element.src = props.episode.url;
        return;
      }
      failed.value = '当前浏览器不支持此 HLS 视频，请换用较新的浏览器。';
      return;
    }
    hls = new HlsPlayer({ maxBufferLength: 30, maxMaxBufferLength: 60 });
    hls.on(HlsPlayer.Events.ERROR, (_event, data) => {
      if (current === generation && data.fatal) {
        hls?.destroy();
        hls = undefined;
        fail();
      }
    });
    hls.loadSource(props.episode.url);
    hls.attachMedia(element);
  } catch {
    if (current === generation) fail();
  }
}
onMounted(() => {
  window.addEventListener('pointermove', movePointer, true);
  window.addEventListener('pointerup', releasePointer, true);
  window.addEventListener('pointercancel', releasePointer, true);
  window.addEventListener('blur', leavePage);
  document.addEventListener('visibilitychange', leavePage);
  document.addEventListener('fullscreenchange', leavePage);
  void load();
});
watch(
  () => props.episode,
  () => void load(),
  { flush: 'post' },
);
onBeforeUnmount(() => {
  stop();
  window.removeEventListener('pointermove', movePointer, true);
  window.removeEventListener('pointerup', releasePointer, true);
  window.removeEventListener('pointercancel', releasePointer, true);
  window.removeEventListener('blur', leavePage);
  document.removeEventListener('visibilitychange', leavePage);
  document.removeEventListener('fullscreenchange', leavePage);
});
</script>

<style scoped>
.series-video {
  min-width: 0;
}
.player-stage {
  position: relative;
}
.player-toolbar {
  justify-content: flex-start;
  gap: var(--app-space-2) var(--app-space-4);
  margin-top: var(--app-space-3);
}
.player-rate-form {
  width: min(240px, 100%);
}
.player-hint {
  margin: 0;
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  line-height: 1.6;
}
.player-speed-indicator {
  position: absolute;
  top: var(--app-space-3);
  left: 50%;
  transform: translateX(-50%);
  max-width: calc(100% - var(--app-space-6));
  padding: var(--app-space-2) var(--app-space-3);
  border-radius: var(--app-radius-control);
  color: var(--theme-text);
  background: var(--el-bg-color-overlay);
  box-shadow: var(--app-shadow-panel);
  font-size: var(--app-font-caption-size);
  line-height: 1.5;
  pointer-events: none;
}
.series-video video {
  touch-action: pan-y;
  user-select: none;
  -webkit-touch-callout: none;
}
.series-video video,
.series-video iframe {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  max-height: 55dvh;
  border: 0;
  border-radius: var(--app-radius-control);
  background: #000;
}
.video-feedback {
  margin: var(--app-space-2) 0 0;
  color: var(--el-color-danger);
  font-size: var(--app-font-caption-size);
}
</style>
