<template>
  <div class="book-pdf">
    <div
      ref="viewport"
      class="book-pdf__viewport"
      role="region"
      aria-label="PDF 正文"
      tabindex="0"
      :aria-busy="busy"
    >
      <div ref="sheet" class="book-pdf__sheet"></div>
      <div v-if="busy && !rendered" class="app-loading-state" role="status">正在渲染 PDF…</div>
      <p v-if="failed" class="app-table__notice" role="alert">
        此页 PDF 无法显示。<el-button text @click="retry++">重试</el-button>
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

const props = defineProps<{ pdf: PDFDocumentProxy; page: number; zoom: number }>();
const viewport = ref<HTMLDivElement>();
const sheet = ref<HTMLDivElement>();
const width = ref(0);
const busy = ref(true);
const failed = ref(false);
const retry = ref(0);
const rendered = ref(0);
const observer = new ResizeObserver(([entry]) => {
  width.value = Math.floor(entry.contentRect.width);
});
onMounted(() => {
  if (viewport.value) observer.observe(viewport.value);
});
onBeforeUnmount(() => observer.disconnect());

watch(
  [() => props.pdf, () => props.page, width, () => props.zoom, retry],
  async ([pdf, pageNumber, size, percent], _, onCleanup) => {
    if (!size || !sheet.value) return;
    let cancelled = false;
    let task: RenderTask | undefined;
    onCleanup(() => {
      cancelled = true;
      task?.cancel();
    });
    busy.value = true;
    failed.value = false;
    if (pageNumber !== rendered.value) {
      sheet.value.replaceChildren();
      rendered.value = 0;
      viewport.value?.scrollTo(0, 0);
    }
    try {
      const page = await pdf.getPage(pageNumber);
      if (cancelled) return;
      const original = page.getViewport({ scale: 1 });
      const cssWidth = Math.round((size * percent) / 100);
      // Bound memory on high-DPI screens and unusually large scans.
      const scale = Math.min(
        (cssWidth * Math.max(1.5, window.devicePixelRatio)) / original.width,
        Math.sqrt(12_000_000 / (original.width * original.height)),
        8192 / Math.max(original.width, original.height),
      );
      const view = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(view.width);
      canvas.height = Math.ceil(view.height);
      canvas.style.width = cssWidth + 'px';
      canvas.setAttribute('aria-label', `PDF 第 ${pageNumber} 页`);
      task = page.render({ canvas, viewport: view });
      await task.promise;
      if (cancelled || !sheet.value) return;
      sheet.value.replaceChildren(canvas);
      rendered.value = pageNumber;
      page.cleanup();
    } catch {
      if (!cancelled) failed.value = true;
    } finally {
      if (!cancelled) busy.value = false;
    }
  },
);
</script>

<style scoped>
.book-pdf {
  min-width: 0;
}
.book-pdf__viewport {
  overflow: auto;
  overscroll-behavior: contain;
  max-height: min(60dvh, calc(var(--app-height) - 240px));
  min-height: 120px;
  background: var(--app-control-bg);
  border-radius: var(--app-radius-control);
}
.book-pdf__sheet :deep(canvas) {
  display: block;
  margin-inline: auto;
  max-width: none;
}
@media (max-width: 540px) {
  .book-pdf__viewport {
    max-height: min(60dvh, calc(var(--app-height) - 286px));
  }
}
@media (max-height: 480px) and (min-width: 541px) {
  .book-pdf__viewport {
    max-height: calc(var(--app-height) - 216px);
  }
}
</style>
