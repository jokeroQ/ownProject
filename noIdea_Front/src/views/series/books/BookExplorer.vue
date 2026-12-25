<template>
  <section
    class="book-explorer"
    aria-label="图书检索与个人书架"
    @dragover.prevent
    @drop.prevent="dragBookId = ''"
  >
    <section class="app-panel book-controls">
      <div class="app-toolbar">
        <nav class="app-tabs" aria-label="图书与书架">
          <button
            type="button"
            :class="{ active: scope === 'discover' }"
            :aria-pressed="scope === 'discover'"
            @click="chooseScope('discover')"
          >
            发现图书
          </button>
          <button
            type="button"
            :class="{ active: scope === 'shelf' }"
            :aria-pressed="scope === 'shelf'"
            @click="chooseScope('shelf')"
          >
            我的书架 {{ counts.all }}
          </button>
        </nav>
        <form
          class="app-search book-search"
          @submit.prevent="search"
          @compositionstart="composing = true"
          @compositionend="composing = false"
        >
          <el-input
            v-model="keywords[scope]"
            :prefix-icon="Search"
            :placeholder="
              scope === 'shelf' ? '搜索书架中的书名、作者' : '搜索书名，外文书可输入原文名'
            "
            aria-label="图书关键词"
            maxlength="80"
            clearable
            @clear="search"
          />
          <el-button
            type="primary"
            :icon="Search"
            native-type="submit"
            :loading="loading && keywords[scope].trim() === submittedKeyword"
            >检索</el-button
          >
        </form>
      </div>
      <div v-if="scope === 'discover'" class="app-toolbar book-source-filter">
        <label for="book-source">来源</label>
        <el-select id="book-source" v-model="source" aria-label="图书来源" @change="search">
          <el-option value="all" label="全部来源" />
          <el-option value="douban" label="豆瓣读书" />
          <el-option value="openlibrary" label="Open Library" />
          <el-option value="wikisource" label="维基文库 · 公开正文" />
        </el-select>
      </div>
      <nav v-else class="app-tabs book-source-filter" aria-label="书架阅读状态">
        <button
          v-for="option in lists"
          :key="option.value"
          type="button"
          :class="{ active: list === option.value }"
          :aria-pressed="list === option.value"
          @click="chooseList(option.value)"
        >
          {{ option.label }} {{ counts[option.value] }}
        </button>
      </nav>
    </section>
    <p v-if="scope === 'discover'" class="book-notice">
      优先展示可在线阅读的图书。<template v-if="canEdit"
        >可将 TXT 或 PDF 拖到对应书卡，或在阅读窗口选择文件。</template
      >
    </p>
    <p v-if="statusError" class="app-table__notice" role="alert">
      {{ statusError }}
      <el-button text :loading="statusLoading" @click="loadStatus">重试书架</el-button>
    </p>
    <p v-if="error" class="app-table__notice" role="alert">
      {{ error }} <el-button text :disabled="loading" @click="load">重试</el-button>
    </p>
    <p
      v-if="scope === 'discover' && result?.sources.some((row) => row.state === 'unavailable')"
      class="book-notice"
      role="status"
    >
      暂不可用：{{
        result.sources
          .filter((row) => row.state === 'unavailable')
          .map((row) => row.label)
          .join('、')
      }}。可切换来源或重试，已返回的结果仍可使用。
    </p>
    <div class="book-results" :aria-busy="loading">
      <div v-if="loading && !items.length" class="app-loading-state" role="status">
        {{ scope === 'shelf' ? '正在读取书架…' : '正在检索图书…' }}
      </div>
      <div v-if="loading && items.length" class="book-results__loading app-panel" role="status">
        {{ scope === 'shelf' ? '正在读取书架…' : '正在检索图书…' }}
      </div>
      <div v-if="items.length" class="book-grid" :inert="loading">
        <article
          v-for="book in items"
          :key="book.id"
          class="app-panel book-card"
          :class="{ 'book-card--drop': dragBookId === book.id }"
          :data-book-id="book.id"
          @dragover.prevent="dragOverBook($event, book)"
          @dragleave="leaveBook($event)"
          @drop.prevent.stop="dropOnBook($event, book)"
        >
          <button
            type="button"
            class="book-cover"
            :aria-label="`查看图书 ${book.title}`"
            @click="openDetail(book)"
          >
            <SeriesPoster :src="book.cover" :title="book.title" kind="book" />
          </button>
          <div class="book-card__body">
            <button type="button" class="book-title" @click="openDetail(book)">
              {{ book.title }}
            </button>
            <p>{{ book.authors.join(' / ') || '作者信息待补充' }}</p>
            <p>{{ book.year || '年份未提供' }} · {{ book.sourceLabel }}</p>
            <p>{{ rating(book) }}</p>
            <el-button
              text
              :icon="Reading"
              :disabled="statusLoading"
              :aria-label="`阅读 ${book.title}`"
              @click="openReader(book)"
              >{{ readingLabel(book) }}</el-button
            >
          </div>
          <BookActions
            class="book-card__actions"
            :book="book"
            :entry="states[book.id]"
            :busy="statusLoading || Boolean(statusError) || busy.has(book.id)"
            @toggle="toggle(book)"
            @status="save(book, { readStatus: $event })"
          />
        </article>
      </div>
      <div v-else-if="!loading && !error" class="app-empty">
        <div class="app-empty__icon">
          <el-icon><Reading /></el-icon>
        </div>
        <h2 class="app-empty__title">
          {{ scope === 'shelf' ? '书架中暂无符合条件的图书' : '暂无匹配图书' }}
        </h2>
        <p class="app-empty__description">
          {{
            scope === 'shelf'
              ? '在发现图书中加入书架，或调整阅读状态和关键词。'
              : '试试其他书名、原文名称或来源。公开正文主要收录经典作品。'
          }}
        </p>
        <el-button v-if="scope === 'shelf' && submittedKeyword" text @click="chooseList(list)"
          >清空书架搜索</el-button
        >
      </div>
    </div>
    <div v-if="items.length || page > 1" class="app-table-pagination">
      <span role="status"
        >{{ scope === 'shelf' ? `共 ${shelf?.total || 0} 本` : `本页 ${items.length} 本` }} · 第
        {{ page }} 页</span
      >
      <div class="app-table__row-actions">
        <el-tooltip content="上一页" :trigger-keys="[]"
          ><span
            ><el-button
              class="app-icon-button"
              :icon="ArrowLeft"
              aria-label="图书上一页"
              :disabled="loading || page <= 1"
              @click="turn(-1)" /></span
        ></el-tooltip>
        <el-tooltip content="下一页" :trigger-keys="[]"
          ><span
            ><el-button
              class="app-icon-button"
              :icon="ArrowRight"
              aria-label="图书下一页"
              :disabled="loading || !hasMore"
              @click="turn(1)" /></span
        ></el-tooltip>
      </div>
    </div>
    <el-dialog v-model="detailVisible" title="图书详情" width="620" @closed="openPendingReader">
      <div v-if="selected" class="book-detail">
        <div class="book-detail__cover">
          <SeriesPoster :src="selected.cover" :title="selected.title" kind="book" eager retryable />
        </div>
        <div>
          <h2>{{ selected.title }}</h2>
          <p>{{ selected.authors.join(' / ') || '作者信息待补充' }}</p>
          <p>{{ selected.year || '年份未提供' }} · {{ selected.sourceLabel }}</p>
          <p>
            {{ rating(selected)
            }}<span v-if="selected.ratingCount"> · {{ selected.ratingCount }} 人评分</span>
          </p>
          <BookActions
            :book="selected"
            :entry="states[selected.id]"
            :busy="statusLoading || Boolean(statusError) || busy.has(selected.id)"
            @toggle="toggle(selected)"
            @status="save(selected, { readStatus: $event })"
          />
        </div>
        <p v-if="detailLoading" class="book-detail__summary" role="status">正在读取详情…</p>
        <p v-if="detailError" class="book-detail__summary" role="alert">
          {{ detailError }} <el-button text @click="openDetail(selected)">重试</el-button>
        </p>
        <p class="book-detail__summary">
          {{ selected.summary || '来源暂未提供简介，可前往来源页查看。' }}
        </p>
      </div>
      <template #footer>
        <template v-if="selected">
          <el-button v-if="!hasText(selected)" @click="findPublic(selected)"
            >查找公开版本</el-button
          >
          <el-button tag="a" :href="selected.url" target="_blank" rel="noopener noreferrer"
            >来源页</el-button
          >
          <el-button
            type="primary"
            :icon="Reading"
            :disabled="statusLoading"
            @click="openReader(selected)"
            >{{ readingLabel(selected) }}</el-button
          >
        </template>
      </template>
    </el-dialog>
    <BookReader
      v-model:visible="readerVisible"
      :book="readerBook"
      :has-local-book="Boolean(readerBook && localBooks.has(readerBook.id))"
      :dropped-file="droppedFile"
      :progress="readerBook ? states[readerBook.id]?.progress || null : null"
      :progress-message="progressMessage"
      @progress="saveProgress"
      @local-change="updateLocalBook"
    />
  </section>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, ArrowRight, Reading, Search } from '@element-plus/icons-vue';
import {
  bookDetail,
  bookShelf,
  bookStatus,
  removeBook,
  saveBook,
  searchBooks,
  type Book,
  type BookList,
  type BookProgress,
  type BookSearchResult,
  type BookShelfResult,
  type BookState,
  type ReadStatus,
} from '@/api/books';
import { getErrorMessage } from '@/utils/errors';
import { getCurrentUser } from '@/utils/auth';
import { useFeatureAccess } from '@/utils/featureAccess';
import SeriesPoster from '../SeriesPoster.vue';
import BookActions from './BookActions.vue';
import BookReader from './BookReader.vue';
import { listLocalBooks, removeLocalBook, type LocalFormat } from './localBooks';
const userId = getCurrentUser()?.id;
const localBooks = ref(new Map<string, LocalFormat>());
const dragBookId = ref('');
const droppedFile = ref<File>();
const route = useRoute(),
  router = useRouter(),
  { canEdit } = useFeatureAccess('series');
const lists: { value: BookList; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'want', label: '想读' },
  { value: 'reading', label: '在读' },
  { value: 'read', label: '已读' },
];
const scope = ref<'discover' | 'shelf'>(route.query.bookView === 'shelf' ? 'shelf' : 'discover');
const keywords = reactive({ discover: '', shelf: '' });
if (typeof route.query.bookKeyword === 'string') {
  keywords[scope.value] = route.query.bookKeyword.slice(0, 80);
}
const submittedKeyword = ref(keywords[scope.value].trim());
const source = ref(
  ['douban', 'openlibrary', 'wikisource'].includes(String(route.query.bookSource))
    ? String(route.query.bookSource)
    : 'all',
);
const list = ref<BookList>(
  lists.some((option) => option.value === route.query.bookList)
    ? (route.query.bookList as BookList)
    : 'all',
);
const page = ref(
  /^\d+$/.test(String(route.query.bookPage))
    ? Math.max(1, Math.min(50, Number(route.query.bookPage)))
    : 1,
);
const loading = ref(false),
  error = ref(''),
  statusLoading = ref(true),
  statusError = ref('');
const result = ref<BookSearchResult | null>(null),
  shelf = ref<BookShelfResult | null>(null);
const states = reactive<Record<string, BookState>>({}),
  busy = reactive(new Set<string>()),
  saveErrors = reactive<Record<string, string>>({});
const queues = new Map<string, Promise<void>>(),
  writes = new Set<AbortController>();
let controller: AbortController | undefined,
  statusController: AbortController | undefined,
  active = true;
const composing = ref(false);
const items = computed(() => {
  if (scope.value === 'shelf') return shelf.value?.items || [];
  return [...(result.value?.items || [])].sort((a, b) => Number(hasText(b)) - Number(hasText(a)));
});
const hasMore = computed(() =>
  scope.value === 'shelf' ? shelf.value?.hasMore : result.value?.hasMore,
);
const counts = computed(
  () =>
    Object.fromEntries(
      lists.map((option) => [
        option.value,
        Object.values(states).filter(
          (entry) =>
            entry.readStatus && (option.value === 'all' || entry.readStatus === option.value),
        ).length,
      ]),
    ) as Record<BookList, number>,
);
function remember() {
  void router.replace({
    query: {
      ...route.query,
      view: 'books',
      bookView: scope.value,
      bookKeyword: submittedKeyword.value || undefined,
      bookSource: source.value,
      bookList: list.value,
      bookPage: String(page.value),
    },
  });
}
async function load() {
  controller?.abort();
  const request = new AbortController();
  controller = request;
  loading.value = true;
  error.value = '';
  remember();
  try {
    if (scope.value === 'shelf') {
      const data = await bookShelf(
        { keyword: submittedKeyword.value, list: list.value, page: page.value },
        request.signal,
      );
      if (!request.signal.aborted) {
        if (!data.items.length && page.value > 1) {
          page.value = Math.max(1, Math.ceil(data.total / data.pageSize));
          void load();
          return;
        }
        shelf.value = data;
      }
    } else {
      const data = await searchBooks(
        { keyword: submittedKeyword.value, source: source.value, page: page.value },
        request.signal,
      );
      if (!request.signal.aborted) {
        result.value = data;
        if (data.unavailable) error.value = '当前图书来源暂不可用，请重试或切换来源。';
      }
    }
  } catch (e) {
    if (!request.signal.aborted) {
      result.value = null;
      shelf.value = null;
      error.value = getErrorMessage(e, '图书读取失败，请重试');
    }
  } finally {
    if (controller === request) loading.value = false;
  }
}
async function loadStatus() {
  statusController?.abort();
  const request = new AbortController();
  statusController = request;
  statusLoading.value = true;
  statusError.value = '';
  try {
    const [data, formats] = await Promise.all([
      bookStatus(request.signal),
      userId ? listLocalBooks(userId).catch(() => undefined) : undefined,
    ]);
    if (!request.signal.aborted) {
      if (formats) localBooks.value = formats;
      for (const key of Object.keys(states)) delete states[key];
      for (const entry of data.entries) states[entry.id] = entry;
    }
  } catch (e) {
    if (!request.signal.aborted)
      statusError.value = getErrorMessage(e, '书架状态读取失败，暂不能修改书架');
  } finally {
    if (statusController === request) statusLoading.value = false;
  }
}
function search() {
  if (composing.value) return;
  submittedKeyword.value = keywords[scope.value].trim();
  page.value = 1;
  void load();
}
function chooseScope(value: 'discover' | 'shelf') {
  scope.value = value;
  if (value === 'shelf') chooseList('all');
  else search();
}
function chooseList(value: BookList) {
  list.value = value;
  keywords.shelf = '';
  search();
}
function turn(direction: number) {
  page.value += direction;
  void load();
  document.querySelector('.series-page')?.scrollTo({ top: 0 });
}
function rating(book: Book) {
  return book.score === null
    ? book.ratingState === 'pending'
      ? '评分待获取 · 打开详情查看'
      : '暂无评分'
    : `${book.sourceLabel} ${book.score.toFixed(1)} / ${book.scoreMax}`;
}
function hasText(book: Book) {
  return Boolean(
    book.readable ||
      book.publicEditionId ||
      states[book.id]?.progress ||
      localBooks.value.has(book.id),
  );
}
function readingLabel(book: Book) {
  const format = localBooks.value.get(book.id);
  if (format) return '继续阅读 ' + format;
  if (states[book.id]?.progress) return '继续阅读';
  return hasText(book) ? '在线阅读' : canEdit.value ? '查找版本 / 导入' : '查找版本';
}
function save(book: Book, patch: { readStatus?: ReadStatus; progress?: BookProgress }) {
  if (!active || !canEdit.value || statusLoading.value || statusError.value) return;
  const id = book.id;
  busy.add(id);
  const operation = (queues.get(id) || Promise.resolve())
    .then(async () => {
      if (!active) return;
      const request = new AbortController();
      writes.add(request);
      try {
        const data = await saveBook(book, patch, request.signal);
        if (active) {
          states[id] = data;
          delete saveErrors[id];
          if (!patch.progress) ElMessage.success({ message: '书架已更新', grouping: true });
          if (scope.value === 'shelf') await load();
        }
      } catch {
        if (patch.progress && active && !request.signal.aborted)
          saveErrors[id] = '进度尚未保存，请重试当前阅读页。';
      } finally {
        writes.delete(request);
      }
    })
    .finally(() => {
      if (queues.get(id) === operation) {
        queues.delete(id);
        busy.delete(id);
      }
    });
  queues.set(id, operation);
}
async function toggle(book: Book) {
  if (!canEdit.value || statusLoading.value || statusError.value || busy.has(book.id)) return;
  if (!states[book.id]?.readStatus) {
    save(book, { readStatus: 'want' });
    return;
  }
  try {
    await ElMessageBox.confirm(
      `将《${book.title}》移出书架？阅读状态、进度${localBooks.value.has(book.id) ? '和本机文件副本' : ''}也会删除。`,
      '移出书架',
      { type: 'warning', confirmButtonText: '移出', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  if (!active) return;
  const request = new AbortController();
  writes.add(request);
  busy.add(book.id);
  try {
    await removeBook(book.id, request.signal);
    if (userId && localBooks.value.has(book.id)) {
      try {
        await removeLocalBook(userId, book.id);
        localBooks.value.delete(book.id);
      } catch (e) {
        ElMessage.warning(getErrorMessage(e, '书架已更新，本机文件未能移除'));
      }
    }
    if (active) {
      delete states[book.id];
      delete saveErrors[book.id];
      if (scope.value === 'shelf') await load();
      ElMessage.success('已移出书架');
    }
  } catch {
    /* Shared interceptor reports the error; keep the book and progress. */
  } finally {
    writes.delete(request);
    busy.delete(book.id);
  }
}
const selected = ref<Book | null>(null),
  detailVisible = ref(false),
  detailLoading = ref(false),
  detailError = ref('');
let detailController: AbortController | undefined;
async function openDetail(book: Book) {
  detailController?.abort();
  const request = new AbortController();
  detailController = request;
  selected.value = book;
  detailVisible.value = true;
  detailLoading.value = true;
  detailError.value = '';
  try {
    const data = await bookDetail(book.id, request.signal);
    if (!request.signal.aborted) {
      selected.value = {
        ...book,
        ...data,
        authors: data.authors.length ? data.authors : book.authors,
        cover: data.cover || book.cover,
        year: data.year ?? book.year,
        score: data.score ?? book.score,
        ratingCount: data.ratingCount ?? book.ratingCount,
        summary: data.summary || book.summary,
      };
      for (const collection of [result.value?.items, shelf.value?.items]) {
        const row = collection?.find((item) => item.id === book.id);
        if (row) Object.assign(row, selected.value);
      }
    }
  } catch (e) {
    if (!request.signal.aborted)
      detailError.value = getErrorMessage(e, '详情读取失败，可重试或前往来源页');
  } finally {
    if (detailController === request) detailLoading.value = false;
  }
}
watch(detailVisible, (visible) => {
  if (!visible) detailController?.abort();
});
function findPublic(book: Book) {
  detailVisible.value = false;
  keywords.discover = book.title.slice(0, 80);
  source.value = 'wikisource';
  scope.value = 'discover';
  search();
}
const readerVisible = ref(false),
  readerBook = ref<Book | null>(null);
let pendingReader: Book | null = null;
const progressMessage = computed(() =>
  !canEdit.value
    ? '只读模式：可阅读，进度不写入书架。'
    : statusError.value
      ? '书架暂不可用，本次阅读进度尚未保存。'
      : readerBook.value && saveErrors[readerBook.value.id]
        ? saveErrors[readerBook.value.id]
        : readerBook.value && busy.has(readerBook.value.id)
          ? '正在保存阅读进度…'
          : '阅读时自动加入在读，并保存章节与页码。已读状态会保留。',
);
function canDropOnBook(book: Book) {
  return (
    userId &&
    canEdit.value &&
    !statusLoading.value &&
    !loading.value &&
    !busy.has(book.id) &&
    !readerVisible.value &&
    !detailVisible.value
  );
}
function dragOverBook(event: DragEvent, book: Book) {
  if (!event.dataTransfer?.types.includes('Files')) return;
  const accepted = canDropOnBook(book);
  event.dataTransfer.dropEffect = accepted ? 'copy' : 'none';
  dragBookId.value = accepted && !localBooks.value.has(book.id) ? book.id : '';
}
function leaveBook(event: DragEvent) {
  if (
    event.relatedTarget instanceof Node &&
    (event.currentTarget as HTMLElement).contains(event.relatedTarget)
  )
    return;
  dragBookId.value = '';
}
function dropOnBook(event: DragEvent, book: Book) {
  dragBookId.value = '';
  const files = event.dataTransfer?.files;
  if (!canDropOnBook(book) || !files?.length) return;
  if (files.length > 1) return ElMessage.warning('每次请只拖入一个文件。');
  if (localBooks.value.has(book.id))
    return ElMessage.warning('本书已有本机文件，请先在阅读窗口中移除。');
  openReader(book, files[0]);
}
watch(readerVisible, (visible) => {
  if (!visible) droppedFile.value = undefined;
});
function openReader(book: Book, file?: File) {
  if (detailVisible.value) {
    pendingReader = book;
    detailVisible.value = false;
    return;
  }
  readerBook.value = book;
  droppedFile.value = file;
  readerVisible.value = true;
}
function openPendingReader() {
  const book = pendingReader;
  pendingReader = null;
  if (book) openReader(book);
}
function saveProgress(progress: BookProgress) {
  if (readerBook.value) save(readerBook.value, { progress });
}
function updateLocalBook(book: Book, format: LocalFormat | null) {
  droppedFile.value = undefined;
  if (!format) {
    localBooks.value.delete(book.id);
    return;
  }
  localBooks.value.set(book.id, format);
  const status = states[book.id]?.readStatus;
  if (statusError.value) ElMessage.warning('已保存到本机，书架暂不可用，请稍后手动加入书架。');
  else if (!status || status === 'want') save(book, { readStatus: 'reading' });
}
function reload() {
  void loadStatus();
  void load();
}
defineExpose({ reload, loading });
onMounted(reload);
onBeforeUnmount(() => {
  active = false;
  controller?.abort();
  statusController?.abort();
  detailController?.abort();
  for (const request of writes) request.abort();
});
</script>
<style scoped>
.book-explorer {
  display: flex;
  flex-direction: column;
  gap: var(--app-space-4);
  min-width: 0;
}
.book-controls {
  padding: var(--app-space-4);
}
.book-search {
  display: flex;
  gap: var(--app-space-2);
  flex: 1;
  max-width: 520px;
  min-width: min(100%, 260px);
}
.book-search .el-input {
  min-width: 0;
}
.book-source-filter {
  margin-top: var(--app-space-3);
  justify-content: flex-start;
}
.book-source-filter .el-select {
  width: min(240px, 100%);
}
.book-notice,
.book-card__body > p {
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  overflow-wrap: anywhere;
}
.book-results {
  position: relative;
  min-width: 0;
}
.book-results__loading {
  position: absolute;
  z-index: 1;
  inset-block-start: var(--app-space-3);
  inset-inline-start: 50%;
  translate: -50% 0;
  padding: var(--app-space-2) var(--app-space-4);
  white-space: nowrap;
}
.book-grid[inert] {
  opacity: 0.55;
}
.book-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: var(--app-space-4);
}
.book-card {
  display: grid;
  grid-template-columns: 80px minmax(0, 1fr);
  gap: var(--app-space-3);
  padding: var(--app-space-4);
  align-content: start;
}
.book-card--drop {
  border-color: var(--el-color-primary);
  box-shadow: inset 0 0 0 1px var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
.book-cover,
.book-detail__cover {
  position: relative;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: var(--app-radius-control);
}
.book-cover {
  border: 0;
  padding: 0;
  cursor: pointer;
  align-self: start;
}
.book-card__body {
  min-width: 0;
}
.book-card__body > p {
  margin-top: var(--app-space-2);
}
.book-title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--theme-text);
  text-align: left;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.book-title:hover {
  color: var(--ui-accent-text);
}
.book-card__actions {
  grid-column: 1 / -1;
  justify-content: flex-end;
}
.book-detail {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: start;
  gap: var(--app-space-4);
}
.book-detail h2 {
  font-size: 18px;
  overflow-wrap: anywhere;
}
.book-detail p {
  margin: var(--app-space-3) 0;
  overflow-wrap: anywhere;
}
.book-detail__summary {
  grid-column: 1 / -1;
  white-space: pre-wrap;
}
@media (max-width: 600px) {
  .book-search {
    max-width: none;
  }
  .book-detail {
    grid-template-columns: 72px minmax(0, 1fr);
  }
}
</style>
