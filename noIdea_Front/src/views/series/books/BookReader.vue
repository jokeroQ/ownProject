<template>
  <el-dialog
    :model-value="visible"
    :title="book?.title || '图书阅读'"
    :width="book?.readable || editionId ? 900 : 500"
    @update:model-value="emit('update:visible', $event)"
  >
    <div class="book-reader">
      <div v-if="book" class="app-toolbar book-reader__toolbar">
        <label v-if="data" for="book-chapter">章节</label>
        <el-select
          v-if="data"
          id="book-chapter"
          :model-value="data.chapter"
          aria-label="阅读章节"
          filterable
          :disabled="loading"
          @change="load({ chapter: $event, page: 1 })"
        >
          <el-option
            v-for="chapter in data.chapters"
            :key="chapter"
            :value="chapter"
            :label="chapter"
          />
        </el-select>
        <a :href="originalUrl" target="_blank" rel="noopener noreferrer">{{
          editionId ? '查看原文' : '图书来源页'
        }}</a>
      </div>
      <p v-if="error" role="alert" class="app-table__notice">
        {{ error }}
        <el-button text :disabled="loading" @click="retry">重试</el-button>
        <el-button
          v-if="editionId && !data && target.chapter"
          text
          @click="load({ chapter: '', page: 1 })"
          >从头阅读</el-button
        >
      </p>
      <div v-if="loading && !data" class="app-loading-state" role="status">
        {{ editionId ? '正在读取正文…' : '正在查找可读版本…' }}
      </div>
      <article
        v-if="data"
        ref="textElement"
        class="book-reader__text"
        tabindex="0"
        aria-label="图书正文"
        :aria-busy="loading"
      >
        {{ data.text }}
      </article>
      <div v-else-if="!loading && !error" class="app-empty">
        <h2 class="app-empty__title">
          {{
            reading?.edition
              ? '找到公开版本'
              : reading?.external
                ? '通过来源平台阅读'
                : '暂未找到可读版本'
          }}
        </h2>
        <p v-if="reading?.edition" class="app-empty__description">
          可阅读维基文库的《{{ reading.edition.title }}》。该版本独立于检索到的出版版次。
        </p>
        <p v-else class="app-empty__description">
          {{
            reading?.external
              ? '可用的正文、试读页数及借阅规则由来源平台提供。'
              : '可打开图书来源页查看试读或借阅信息。'
          }}
        </p>
      </div>
      <p v-if="data && reading?.edition" class="app-form-help">
        当前阅读 {{ data.title }} 的维基文库版。
      </p>
      <p v-if="data" class="app-form-help" role="status">
        {{ loading ? '正在读取正文…' : progressMessage }}
      </p>
      <p v-if="data" class="app-form-help">{{ data.attribution }}</p>
    </div>
    <template #footer>
      <div class="app-toolbar book-reader__footer">
        <div v-if="data" class="app-toolbar book-reader__pagination" aria-label="阅读翻页">
          <el-tooltip content="上一页或上一章" :trigger-keys="[]">
            <span
              ><el-button
                class="app-icon-button"
                :icon="ArrowLeft"
                aria-label="阅读上一页"
                :disabled="loading || (data.page <= 1 && chapterIndex <= 0)"
                @click="turn(-1)"
            /></span>
          </el-tooltip>
          <span>第 {{ data.page }} / {{ data.totalPages }} 页</span>
          <el-tooltip content="下一页或下一章" :trigger-keys="[]">
            <span
              ><el-button
                class="app-icon-button"
                :icon="ArrowRight"
                aria-label="阅读下一页"
                :disabled="
                  loading ||
                  (data.page >= data.totalPages && chapterIndex >= data.chapters.length - 1)
                "
                @click="turn(1)"
            /></span>
          </el-tooltip>
        </div>
        <el-button
          v-if="reading?.edition && !editionId"
          type="primary"
          @click="openEdition(reading.edition.id)"
        >
          阅读维基文库版
        </el-button>
        <el-button
          v-if="reading?.external"
          type="primary"
          tag="a"
          :href="reading.external.url"
          target="_blank"
          rel="noopener noreferrer"
          >{{ reading.external.label }}</el-button
        >
        <el-button @click="emit('update:visible', false)">关闭</el-button>
      </div>
    </template>
  </el-dialog>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue';
import {
  bookReading,
  readBook,
  type Book,
  type BookContent,
  type BookProgress,
  type BookReading,
} from '@/api/books';
import { getErrorMessage } from '@/utils/errors';
const props = defineProps<{
  visible: boolean;
  book: Book | null;
  progress: BookProgress | null;
  progressMessage: string;
}>();
const emit = defineEmits<{ 'update:visible': [value: boolean]; progress: [value: BookProgress] }>();
const data = ref<BookContent | null>(null),
  loading = ref(false),
  error = ref('');
const reading = ref<BookReading | null>(null);
const editionId = ref('');
const textElement = ref<HTMLElement>();
let controller: AbortController | undefined;
let target: BookProgress = { chapter: '', page: 1 };
const chapterIndex = computed(() => data.value?.chapters.indexOf(data.value.chapter) ?? 0);
const originalUrl = computed(
  () =>
    data.value?.url ||
    (editionId.value && reading.value?.edition
      ? 'https://zh.wikisource.org/?curid=' + reading.value.edition.id.split(':')[1]
      : props.book?.url),
);

function startPosition(id: string) {
  const progress = props.progress;
  return progress && (progress.editionId || props.book?.id) === id
    ? progress
    : { chapter: '', page: 1 };
}

function openEdition(id: string) {
  editionId.value = id;
  return load(startPosition(id));
}

async function start() {
  const book = props.book;
  if (!book || !props.visible) return;
  controller?.abort();
  data.value = null;
  reading.value = null;
  editionId.value = '';
  if (book.readable) {
    await openEdition(book.id);
    return;
  }
  const request = new AbortController();
  controller = request;
  loading.value = true;
  error.value = '';
  try {
    const options = await bookReading(book.id, request.signal);
    if (request.signal.aborted) return;
    reading.value = options;
    if (options.edition && props.progress?.editionId === options.edition.id) {
      await openEdition(options.edition.id);
    } else if (!options.edition && !options.external && options.lookupFailed) {
      error.value = '阅读来源暂时不可用，请重试或打开图书来源页。';
    }
  } catch (e) {
    if (!request.signal.aborted) error.value = getErrorMessage(e, '暂时无法查找可读版本');
  } finally {
    if (controller === request) loading.value = false;
  }
}

async function load(position: BookProgress) {
  const book = props.book;
  const id = editionId.value;
  if (!book || !props.visible || !id) return;
  controller?.abort();
  const request = new AbortController();
  controller = request;
  target = { ...position };
  loading.value = true;
  error.value = '';
  try {
    const result = await readBook(id, position, request.signal);
    if (!request.signal.aborted) {
      data.value = result;
      emit('progress', {
        chapter: result.chapter,
        page: result.page,
        ...(id !== book.id ? { editionId: id } : {}),
      });
      await nextTick();
      textElement.value?.scrollTo({ top: 0 });
    }
  } catch (e) {
    if (!request.signal.aborted)
      error.value = getErrorMessage(e, '正文暂不可读取，请重试或查看原文');
  } finally {
    if (controller === request) loading.value = false;
  }
}
function retry() {
  if (editionId.value) void load(target);
  else void start();
}
function turn(direction: number) {
  if (!data.value || loading.value) return;
  const value = data.value,
    page = value.page + direction;
  if (page >= 1 && page <= value.totalPages) void load({ chapter: value.chapter, page });
  else {
    const chapter = value.chapters[chapterIndex.value + direction];
    if (chapter) void load({ chapter, page: direction > 0 ? 1 : 2000 });
  }
}
watch(
  () => [props.visible, props.book?.id],
  () => {
    controller?.abort();
    if (props.visible && props.book) void start();
  },
);
onBeforeUnmount(() => controller?.abort());
</script>
<style scoped>
.book-reader {
  display: flex;
  flex-direction: column;
  gap: var(--app-space-3);
  min-width: 0;
}
.book-reader__toolbar .el-select {
  flex: 1;
  min-width: 120px;
  max-width: 520px;
}
.book-reader__text {
  min-height: 120px;
  max-height: 48dvh;
  overflow: auto;
  overscroll-behavior: contain;
  padding: var(--app-space-4);
  border-radius: var(--app-radius-control);
  background: var(--app-control-bg);
  color: var(--theme-text);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 18px;
  line-height: 1.9;
}
.book-reader__pagination {
  justify-content: center;
}
.book-reader__footer {
  width: 100%;
}
</style>
