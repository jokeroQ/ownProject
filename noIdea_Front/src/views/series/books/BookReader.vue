<template>
  <el-dialog
    :model-value="visible"
    :title="book?.title || '图书阅读'"
    :width="book?.readable || editionId || localBook ? 900 : 500"
    @update:model-value="emit('update:visible', $event)"
  >
    <div
      class="book-reader"
      :class="{ 'book-reader--dragging': dragging }"
      @dragover.prevent="dragOver"
      @dragleave="dragLeave"
      @drop.prevent="dropFile"
    >
      <input
        v-if="canImport"
        ref="fileInput"
        type="file"
        accept=".txt,text/plain,.pdf,application/pdf"
        hidden
        @change="chooseFile"
      />
      <div v-if="localBook" class="app-toolbar book-reader__toolbar">
        <span class="book-reader__filename" :title="localBook.name">{{ localBook.name }}</span>
        <div v-if="localBook.format === 'PDF'" class="app-toolbar book-reader__zoom">
          <el-tooltip content="缩小" :trigger-keys="[]">
            <span
              ><el-button
                class="app-icon-button"
                :icon="ZoomOut"
                aria-label="缩小"
                :disabled="zoom <= 75"
                @click="zoom -= 25"
            /></span>
          </el-tooltip>
          <el-tooltip content="适应宽度" :trigger-keys="[]">
            <el-button text aria-label="适应宽度" @click="zoom = 100">{{ zoom }}%</el-button>
          </el-tooltip>
          <el-tooltip content="放大" :trigger-keys="[]">
            <span
              ><el-button
                class="app-icon-button"
                :icon="ZoomIn"
                aria-label="放大"
                :disabled="zoom >= 300"
                @click="zoom += 25"
            /></span>
          </el-tooltip>
        </div>
        <el-button v-if="canEdit" text type="danger" :disabled="loading" @click="removeFile"
          >移除本机 {{ localBook.format }}</el-button
        >
      </div>
      <div v-else-if="book" class="app-toolbar book-reader__toolbar">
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
        <el-button
          v-if="canImport && data"
          text
          :loading="importing"
          :disabled="loading"
          @click="fileInput?.click()"
          >导入文件</el-button
        >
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
      <div v-if="loading && !current" class="app-loading-state book-reader__status" role="status">
        {{ editionId || hasLocalBook || importing ? '正在读取正文…' : '正在查找可读版本…' }}
      </div>
      <BookPdfPage
        v-if="visible && localBook?.format === 'PDF'"
        :pdf="localBook.pdf"
        :page="localBook.page"
        :zoom="zoom"
      />
      <article
        v-else-if="data || localBook?.format === 'TXT'"
        ref="textElement"
        class="book-reader__text"
        tabindex="0"
        aria-label="图书正文"
        :aria-busy="loading"
      >
        {{ localBook?.format === 'TXT' ? localBook.pages[localBook.page - 1] : data?.text }}
      </article>
      <div
        v-else-if="!current && !loading && !error && reading"
        class="app-empty book-reader__status"
      >
        <h2 class="app-empty__title">
          {{ reading?.external ? '可前往来源平台阅读' : '这本书暂无公开正文' }}
        </h2>
        <p class="app-empty__description">
          {{
            reading?.external
              ? '可用的正文、试读页数及借阅规则由来源平台提供。'
              : '可打开图书来源页查看试读或借阅信息。'
          }}
        </p>
      </div>
      <div
        v-if="canImport && !current && (!editionId || error || importing)"
        class="book-reader__drop"
      >
        <el-icon aria-hidden="true"><UploadFilled /></el-icon>
        <div class="book-reader__drop-copy">
          <strong>{{ dragging ? '松开即可导入' : '拖入 TXT 或 PDF 文件' }}</strong>
          <span class="app-form-help"
            >TXT ≤ {{ fileLimits.TXT }} MB，PDF ≤ {{ fileLimits.PDF }} MB</span
          >
        </div>
        <el-button type="primary" :loading="importing" @click="fileInput?.click()"
          >选择文件</el-button
        >
      </div>
      <p v-if="localNotice" class="app-table__notice" role="alert">{{ localNotice }}</p>
      <p v-if="localBook" class="app-form-help" role="status">
        {{
          canEdit ? '文件和页码仅保存在当前浏览器，请保留原文件。' : '只读模式，翻页不会保存进度。'
        }}
      </p>
      <p v-if="data && editionId !== book?.id" class="app-form-help">
        当前阅读 {{ data.title }} 的维基文库版。
      </p>
      <p v-if="data" class="app-form-help" role="status">
        {{ loading ? '正在读取正文…' : progressMessage }}
      </p>
      <p v-if="data" class="app-form-help">{{ data.attribution }}</p>
    </div>
    <template #footer>
      <div class="app-toolbar book-reader__footer">
        <div v-if="current" class="app-toolbar book-reader__pagination" aria-label="阅读翻页">
          <el-tooltip content="上一页或上一章" :trigger-keys="[]">
            <span
              ><el-button
                class="app-icon-button"
                :icon="ArrowLeft"
                aria-label="阅读上一页"
                :disabled="loading || (current.page <= 1 && chapterIndex <= 0)"
                @click="turn(-1)"
            /></span>
          </el-tooltip>
          <span>第 {{ current.page }} / {{ current.totalPages }} 页</span>
          <el-tooltip content="下一页或下一章" :trigger-keys="[]">
            <span
              ><el-button
                class="app-icon-button"
                :icon="ArrowRight"
                aria-label="阅读下一页"
                :disabled="
                  loading ||
                  (current.page >= current.totalPages &&
                    (!data || chapterIndex >= data.chapters.length - 1))
                "
                @click="turn(1)"
            /></span>
          </el-tooltip>
        </div>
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
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import { ArrowLeft, ArrowRight, UploadFilled, ZoomIn, ZoomOut } from '@element-plus/icons-vue';
import {
  bookReading,
  readBook,
  type Book,
  type BookContent,
  type BookProgress,
  type BookReading,
} from '@/api/books';
import { getErrorMessage } from '@/utils/errors';
import { getCurrentUser } from '@/utils/auth';
import { useFeatureAccess } from '@/utils/featureAccess';
import {
  fileLimits,
  getLocalBook,
  importLocalBook,
  removeLocalBook,
  setLocalPage,
  type LocalBook,
  type LocalFormat,
} from './localBooks';
import BookPdfPage from './BookPdfPage.vue';
const props = defineProps<{
  visible: boolean;
  book: Book | null;
  hasLocalBook: boolean;
  droppedFile?: File;
  progress: BookProgress | null;
  progressMessage: string;
}>();
const emit = defineEmits<{
  'update:visible': [value: boolean];
  progress: [value: BookProgress];
  'local-change': [book: Book, format: LocalFormat | null];
}>();
const { canEdit } = useFeatureAccess('series');
const userId = getCurrentUser()?.id;
const localBook = shallowRef<LocalBook>();
const zoom = ref(100);
const dragging = ref(false);
const canImport = computed(
  () => canEdit.value && userId && !props.hasLocalBook && !localBook.value,
);
const fileInput = ref<HTMLInputElement>();
const importing = ref(false);
const localNotice = ref('');
const data = ref<BookContent | null>(null),
  loading = ref(false),
  error = ref('');
const reading = ref<BookReading | null>(null);
const current = computed(() => localBook.value || data.value);
const editionId = ref('');
const textElement = ref<HTMLElement>();
let controller: AbortController | undefined;
let target: BookProgress = { chapter: '', page: 1 };
const chapterIndex = computed(() => data.value?.chapters.indexOf(data.value.chapter) ?? 0);
const originalUrl = computed(
  () =>
    data.value?.url ||
    (editionId.value
      ? 'https://zh.wikisource.org/?curid=' + editionId.value.split(':')[1]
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

async function start(file?: File) {
  const book = props.book;
  if (!book || !props.visible) return;
  controller?.abort();
  data.value = null;
  localBook.value = undefined;
  zoom.value = 100;
  dragging.value = false;
  localNotice.value = '';
  importing.value = false;
  reading.value = null;
  editionId.value = '';
  error.value = '';
  loading.value = false;
  if (file && canImport.value) {
    await importFile(file);
    return;
  }
  const request = new AbortController();
  controller = request;
  loading.value = true;
  try {
    if (userId && props.hasLocalBook) {
      const local = await getLocalBook(userId, book.id, request.signal);
      if (request.signal.aborted) return;
      if (local) {
        localBook.value = local;
        return;
      }
      emit('local-change', book, null);
    }
    const directId = props.progress?.editionId || (book.readable ? book.id : book.publicEditionId);
    if (directId) {
      await openEdition(directId);
      return;
    }
    const options = await bookReading(book.id, request.signal);
    if (request.signal.aborted) return;
    reading.value = options;
    if (options.edition) {
      await openEdition(options.edition.id);
    } else if (!options.external && options.lookupFailed) {
      error.value = '阅读来源暂时不可用，请重试或打开图书来源页。';
    }
  } catch (e) {
    if (!request.signal.aborted) error.value = getErrorMessage(e, '暂时无法查找可读版本');
  } finally {
    if (controller === request) loading.value = false;
  }
}

function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void importFile(file);
}
function dragOver(event: DragEvent) {
  if (!canImport.value || !event.dataTransfer?.types.includes('Files') || importing.value) return;
  dragging.value = true;
  event.dataTransfer.dropEffect = 'copy';
}
function dragLeave(event: DragEvent) {
  if (
    event.relatedTarget instanceof Node &&
    (event.currentTarget as HTMLElement).contains(event.relatedTarget)
  )
    return;
  dragging.value = false;
}
function dropFile(event: DragEvent) {
  dragging.value = false;
  const files = event.dataTransfer?.files;
  if (!canImport.value || !files?.length || importing.value) return;
  if (files.length !== 1) {
    localNotice.value = '每次请只拖入一个文件。';
    return;
  }
  void importFile(files[0]);
}
async function importFile(file: File) {
  const book = props.book;
  if (!canImport.value || !userId || !book || !props.visible || importing.value) return;
  const request = new AbortController();
  controller?.abort();
  controller = request;
  const interrupted = loading.value;
  importing.value = loading.value = true;
  localNotice.value = '';
  try {
    const local = await importLocalBook(userId, book.id, file, request.signal);
    emit('local-change', book, local.format);
    if (request.signal.aborted) return;
    error.value = '';
    localBook.value = local;
    data.value = reading.value = null;
    editionId.value = '';
  } catch (e) {
    if (!request.signal.aborted) {
      request.abort();
      if (interrupted) void start();
      localNotice.value = getErrorMessage(e, '导入失败，请重新选择文件。');
    }
  } finally {
    if (controller === request) importing.value = loading.value = false;
  }
}

async function removeFile() {
  const book = props.book;
  const format = localBook.value?.format;
  if (!book || !userId || !format || !canEdit.value) return;
  try {
    await ElMessageBox.confirm(
      `移除本机的 ${format} 和页码？书架状态和原文件会保留。`,
      '移除本机 ' + format,
      {
        type: 'warning',
        confirmButtonText: '移除',
        cancelButtonText: '取消',
      },
    );
  } catch {
    return;
  }
  if (!props.visible || book.id !== props.book?.id || !canEdit.value) return;
  const request = controller;
  loading.value = true;
  try {
    await removeLocalBook(userId, book.id);
    emit('local-change', book, null);
    if (request && !request.signal.aborted) void start();
  } catch (e) {
    if (request?.signal.aborted) return;
    loading.value = false;
    localNotice.value = getErrorMessage(e, '移除本机文件失败。');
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
  if (localBook.value && props.book && userId && !loading.value) {
    const page = localBook.value.page + direction;
    if (page < 1 || page > localBook.value.totalPages) return;
    const updated = { ...localBook.value, page };
    localBook.value = updated;
    textElement.value?.scrollTo({ top: 0 });
    if (canEdit.value) {
      void setLocalPage(userId, props.book.id, page).catch(() => {
        if (updated === localBook.value) localNotice.value = '本机页码保存失败。';
      });
    }
    return;
  }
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
    if (props.visible && props.book) void start(props.droppedFile);
    else localBook.value = undefined;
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
.book-reader__filename {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.book-reader__zoom {
  gap: var(--app-space-1);
  justify-content: center;
}
.book-reader__status {
  min-height: 0;
  gap: var(--app-space-1);
  padding: var(--app-space-3) 0;
}
.book-reader__drop {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--app-space-3);
  padding: var(--app-space-4);
  border: 1px dashed var(--el-border-color);
  border-radius: var(--app-radius-control);
  background: var(--app-control-bg);
}
.book-reader--dragging .book-reader__drop {
  border-color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.book-reader--dragging .book-reader__text {
  outline: 1px dashed var(--el-color-primary);
  outline-offset: -1px;
}
.book-reader__drop > .el-icon {
  color: var(--ui-accent-text);
  font-size: 24px;
}
.book-reader__drop-copy {
  display: grid;
  gap: var(--app-space-1);
  flex: 1 1 155px;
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
  margin-right: auto;
}
.book-reader__footer {
  width: 100%;
  justify-content: flex-end;
}
@media (max-width: 540px) {
  .book-reader__zoom {
    flex-basis: 100%;
    order: 1;
  }
  .book-reader__toolbar {
    gap: var(--app-space-1);
  }
}
@media (max-height: 480px) {
  .book-reader {
    gap: var(--app-space-2);
  }
}
</style>
