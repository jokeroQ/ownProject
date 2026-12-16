<template>
  <div class="app-page app-page--contained">
    <div class="app-page__content app-page__content--contained">
      <header class="app-page__header">
        <PageBackButton @click="goBack" />
        <div class="app-page__heading">
          <h1 class="app-page__title">备忘清单</h1>
          <FeatureAccessHint />
        </div>
        <el-button
          v-if="canEdit"
          v-edit-access="'memos'"
          type="primary"
          :icon="Plus"
          :disabled="!state || busy"
          @click="openNewMemo"
        >
          新增备忘
        </el-button>
      </header>

      <div class="memo-workspace" :class="{ 'memo-workspace--split': activeMemo }">
        <section class="memo-list app-panel app-scroll-panel" aria-label="备忘列表">
          <div class="app-panel__toolbar app-search">
            <el-input
              v-model="search"
              :prefix-icon="Search"
              clearable
              maxlength="160"
              :disabled="busy"
              placeholder="搜索标题或正文"
              aria-label="搜索备忘"
            />
          </div>
          <div class="app-scroll-panel__body" role="region" aria-label="备忘搜索结果" tabindex="0">
            <p v-if="loading" class="app-loading-state" role="status">正在读取备忘…</p>
            <div v-else-if="!state" class="app-empty" role="status">
              <p class="app-empty__title">备忘加载失败</p>
              <el-button text @click="loadMemos">重试</el-button>
            </div>
            <div v-else-if="!visibleMemos.length" class="app-empty" role="status">
              <p class="app-empty__title">{{ pattern ? '没有匹配的备忘' : '暂无备忘' }}</p>
            </div>
            <ul v-else class="memo-items">
              <li v-for="memo in visibleMemos" :key="memo.id">
                <el-button
                  text
                  class="memo-item"
                  :class="{ 'is-current': activeMemo?.id === memo.id }"
                  :aria-pressed="activeMemo?.id === memo.id"
                  :disabled="busy"
                  :title="memo.title"
                  @click="selectedId = memo.id"
                >
                  <span class="memo-item__title">
                    <template v-for="(part, index) in splitMatches(memo.title)" :key="index">
                      <mark v-if="index % 2">{{ part }}</mark>
                      <template v-else>{{ part }}</template>
                    </template>
                  </span>
                  <span class="memo-item__status">
                    <span v-if="state.defaultId === memo.id">默认</span>
                    <span v-if="drafts.has(memo.id)">未保存</span>
                  </span>
                </el-button>
              </li>
            </ul>
          </div>
        </section>

        <section
          v-if="activeMemo"
          :key="activeMemo.id"
          class="memo-reader app-panel app-scroll-panel"
          aria-label="备忘编辑区"
          @keydown="saveShortcut"
        >
          <div class="app-toolbar app-panel__toolbar">
            <el-input
              v-if="canEdit"
              v-edit-access="'memos'"
              :model-value="activeDraft.title"
              class="memo-title-input"
              aria-label="备忘标题"
              placeholder="输入备忘标题"
              maxlength="80"
              :readonly="busy"
              @update:model-value="updateDraft({ title: $event })"
            />
            <h2 v-else class="memo-title">{{ activeMemo.title }}</h2>
            <div v-if="canEdit" class="app-toolbar__actions">
              <el-button
                v-if="activeMemo.id !== state?.defaultId"
                v-edit-access="'memos'"
                text
                :icon="Star"
                :disabled="busy"
                @click="chooseDefault(activeMemo)"
              >
                设为默认
              </el-button>
              <el-button
                v-edit-access="'memos'"
                type="primary"
                :disabled="!canSaveActive"
                :loading="pending === 'save'"
                @click="saveActiveMemo"
              >
                保存
              </el-button>
              <el-tooltip
                content="删除备忘"
                :trigger-keys="[]"
                :popper-options="viewportPopperOptions"
              >
                <el-button
                  v-edit-access="'memos'"
                  class="app-icon-button"
                  :icon="Delete"
                  aria-label="删除备忘"
                  :disabled="busy"
                  @click="confirmDelete(activeMemo)"
                />
              </el-tooltip>
            </div>
          </div>
          <div class="memo-content app-scroll-panel__body">
            <div
              v-if="pattern"
              ref="highlights"
              class="memo-writing memo-highlight"
              aria-hidden="true"
            >
              <template v-for="(part, index) in bodyParts" :key="index"
                ><mark v-if="index % 2">{{ part }}</mark
                ><template v-else>{{ part }}</template></template
              >
            </div>
            <textarea
              ref="textEditor"
              v-model="editorContent"
              class="app-textarea memo-writing memo-textarea"
              aria-label="备忘正文"
              :placeholder="canEdit ? '输入备忘正文' : '暂无正文'"
              maxlength="8000"
              :readonly="!canEdit || busy"
              @scroll="syncHighlights"
            ></textarea>
          </div>
        </section>
      </div>
    </div>

    <el-dialog
      v-model="editorOpen"
      title="新增备忘"
      width="520"
      append-to-body
      :close-on-click-modal="!busy"
      :close-on-press-escape="!busy"
      :show-close="!busy"
    >
      <form class="app-form" @submit.prevent>
        <div class="app-form-row">
          <label for="memo-title">标题</label>
          <el-input id="memo-title" v-model="newDraft.title" maxlength="80" :disabled="busy" />
        </div>
        <div class="app-form-row">
          <label for="memo-body">正文</label>
          <el-input
            id="memo-body"
            v-model="newDraft.content"
            type="textarea"
            :rows="6"
            maxlength="8000"
            resize="none"
            :disabled="busy"
          />
        </div>
      </form>
      <template #footer>
        <el-button :disabled="busy" @click="editorOpen = false">取消</el-button>
        <el-button
          v-edit-access="'memos'"
          type="primary"
          :disabled="!newDraft.title.trim() || busy"
          :loading="pending === 'save'"
          @click="commitDraft(null, newDraft)"
        >
          保存
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { Delete, Plus, Search, Star } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import PageBackButton from '@/components/navigation/PageBackButton.vue';
import FeatureAccessHint from '@/components/permissions/FeatureAccessHint.vue';
import {
  deleteMemo,
  getMemos,
  saveMemo,
  setDefaultMemo,
  type Memo,
  type MemoDraft,
  type MemoList,
} from '@/api/memos';
import { showErrorMessage } from '@/utils/errors';
import { useFeatureAccess } from '@/utils/featureAccess';
import { viewportPopperOptions } from '@/utils/ui';

defineOptions({ name: 'MemoListPage' });

const route = useRoute();
const router = useRouter();
const { canEdit } = useFeatureAccess('memos');
const state = shallowRef<MemoList | null>(null);
const loading = ref(false);
const pending = ref<'save' | 'default' | 'delete' | null>(null);
const busy = computed(() => pending.value !== null);
const textEditor = ref<HTMLTextAreaElement | null>(null);
const highlights = ref<HTMLElement | null>(null);
const selectedId = ref<string | null>(null);
const search = ref('');
const editorOpen = ref(false);
const newDraft = reactive<MemoDraft>({ title: '', content: '' });
const drafts = reactive(new Map<string, MemoDraft>());
const lifetime = new AbortController();

const pattern = computed(() => {
  const literal = search.value.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return literal ? new RegExp(`(${literal})`, 'iu') : null;
});

function matches(memo: Memo) {
  return !pattern.value || pattern.value.test(memo.title) || pattern.value.test(memo.content);
}

function splitMatches(text: string) {
  return pattern.value ? text.split(pattern.value) : [text];
}

const visibleMemos = computed(() => (state.value?.items ?? []).filter(matches));
const activeMemo = computed(() => {
  const list = visibleMemos.value;
  return (
    list.find((memo) => memo.id === selectedId.value) ??
    list.find((memo) => memo.id === state.value?.defaultId) ??
    list[0]
  );
});
const activeDraft = computed(() => {
  const memo = activeMemo.value;
  return (memo && (drafts.get(memo.id) ?? memo)) ?? { title: '', content: '' };
});
const editorContent = computed({
  get: () => activeDraft.value.content,
  set: (content: string) => updateDraft({ content }),
});
const bodyParts = computed(() => splitMatches(editorContent.value));
const canSaveActive = computed(() => {
  const memo = activeMemo.value;
  return (
    canEdit.value &&
    !busy.value &&
    !!memo &&
    drafts.has(memo.id) &&
    !!activeDraft.value.title.trim()
  );
});
const hasUnsavedChanges = computed(
  () => drafts.size > 0 || (editorOpen.value && !!(newDraft.title || newDraft.content)),
);

function updateDraft(change: Partial<MemoDraft>) {
  const memo = activeMemo.value;
  if (!memo || !canEdit.value || busy.value) return;
  const { title, content } = { ...activeDraft.value, ...change };
  if (title === memo.title && content === memo.content) drafts.delete(memo.id);
  else drafts.set(memo.id, { title, content });
}

function syncHighlights() {
  if (highlights.value && textEditor.value) highlights.value.scrollTop = textEditor.value.scrollTop;
}

function scrollToMatch() {
  const pane = highlights.value;
  const editor = textEditor.value;
  if (!pane || !editor) return;
  const firstMatch = pane.querySelector('mark');
  const padding = parseFloat(getComputedStyle(editor).paddingTop);
  editor.scrollTop = firstMatch ? firstMatch.offsetTop - padding : 0;
  syncHighlights();
}

watch(
  [() => activeMemo.value?.id, pattern],
  (_, __, onCleanup) => {
    const editor = textEditor.value;
    if (!highlights.value || !editor) return;
    scrollToMatch();
    const resize = new ResizeObserver(() => {
      if (document.activeElement !== editor) scrollToMatch();
    });
    resize.observe(editor);
    onCleanup(() => resize.disconnect());
  },
  { flush: 'post' },
);

async function loadMemos() {
  if (loading.value) return;
  loading.value = true;
  try {
    state.value = await getMemos(lifetime.signal);
  } catch (error) {
    showErrorMessage(error, '备忘加载失败，请重试');
  } finally {
    loading.value = false;
  }
}

function openNewMemo() {
  if (!canEdit.value || busy.value || !state.value) return;
  newDraft.title = '';
  newDraft.content = '';
  editorOpen.value = true;
}

function saveActiveMemo() {
  const memo = activeMemo.value;
  if (memo && canSaveActive.value) void commitDraft(memo.id, activeDraft.value);
}

function saveShortcut(event: KeyboardEvent) {
  if (
    !canEdit.value ||
    event.isComposing ||
    !(event.ctrlKey || event.metaKey) ||
    event.key.toLowerCase() !== 's'
  )
    return;
  event.preventDefault();
  saveActiveMemo();
}

async function commitDraft(id: string | null, draft: MemoDraft) {
  if (!canEdit.value || busy.value || !draft.title.trim()) return;
  pending.value = 'save';
  try {
    const result = await saveMemo(id, { title: draft.title, content: draft.content });
    const saved = id ? result.items.find((memo) => memo.id === id) : result.items[0];
    if (saved && !matches(saved)) search.value = '';
    selectedId.value = saved?.id ?? null;
    state.value = result;
    if (id) drafts.delete(id);
    else editorOpen.value = false;
  } catch (error) {
    showErrorMessage(error, '备忘保存失败，请重试');
  } finally {
    pending.value = null;
  }
}

async function chooseDefault(memo: Memo) {
  if (!canEdit.value || busy.value) return;
  pending.value = 'default';
  try {
    state.value = await setDefaultMemo(memo.id);
  } catch (error) {
    showErrorMessage(error, '设置默认备忘失败，请重试');
  } finally {
    pending.value = null;
  }
}

async function confirmDelete(memo: Memo) {
  if (!canEdit.value || busy.value) return;
  pending.value = 'delete';
  try {
    const action = await ElMessageBox.confirm(`删除「${memo.title}」后无法恢复。`, '删除备忘', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      confirmButtonClass: 'el-button--danger',
    }).catch(() => null);
    if (action === 'confirm' && canEdit.value) {
      state.value = await deleteMemo(memo.id);
      drafts.delete(memo.id);
    }
  } catch (error) {
    showErrorMessage(error, '备忘删除失败，请重试');
  } finally {
    pending.value = null;
  }
}

function goBack() {
  const category =
    typeof route.query.fromCategory === 'string' ? route.query.fromCategory : undefined;
  void router.push({ name: 'home', query: category ? { category } : undefined });
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (hasUnsavedChanges.value || busy.value) {
    event.preventDefault();
    event.returnValue = '';
  }
}

onBeforeRouteLeave(async (to) => {
  if (to.name === 'login') return true;
  if (busy.value) return false;
  if (!hasUnsavedChanges.value) return true;
  return ElMessageBox.confirm('还有未保存的备忘修改，要放弃这些修改吗？', '放弃修改', {
    confirmButtonText: '放弃修改',
    cancelButtonText: '继续编辑',
    type: 'warning',
  }).then(
    () => true,
    () => false,
  );
});
onMounted(() => {
  void loadMemos();
  window.addEventListener('beforeunload', beforeUnload);
});
onBeforeUnmount(() => {
  lifetime.abort();
  window.removeEventListener('beforeunload', beforeUnload);
});
</script>

<style scoped>
.memo-workspace {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--app-space-4);
}
.memo-workspace--split {
  grid-template-columns: minmax(220px, 1fr) minmax(0, 2fr);
}
.memo-items {
  margin: 0;
  padding: var(--app-space-2);
  list-style: none;
}
.memo-item {
  justify-content: flex-start;
  width: 100%;
  min-width: 0;
}
.memo-item :deep(> span) {
  flex: 1;
  justify-content: space-between;
  gap: var(--app-space-2);
  min-width: 0;
}
.memo-item.is-current {
  color: var(--ui-accent-text);
  background: var(--app-accent-soft);
}
.memo-item__title {
  overflow: hidden;
  text-overflow: ellipsis;
}
.memo-item__status {
  display: flex;
  flex-shrink: 0;
  gap: var(--app-space-2);
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
}
.memo-item__status:empty {
  display: none;
}
.memo-title-input {
  flex: 1 1 130px;
  min-width: 0;
}
.memo-title {
  min-width: 0;
  margin: 0;
  font-size: var(--app-font-body-size);
  font-weight: 600;
  overflow-wrap: anywhere;
}
.memo-reader .app-toolbar__actions {
  max-width: 100%;
  flex-shrink: 0;
  width: auto;
}
.memo-content {
  position: relative;
  margin: var(--app-space-3);
  overflow: visible;
  border-radius: var(--app-radius-control);
  background: var(--app-control-bg);
}
.memo-writing {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  margin: 0;
  padding: var(--app-space-2) var(--app-space-3);
  font: inherit;
  font-size: var(--app-form-font-size);
  line-height: 1.65;
  overflow-wrap: break-word;
  white-space: pre-wrap;
  tab-size: 4;
}
.memo-textarea {
  width: 100%;
  height: 100%;
  resize: none;
  background: transparent;
}
.memo-highlight {
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: inherit;
  color: transparent;
  pointer-events: none;
}
.memo-highlight::after {
  content: '\200b';
}
.memo-highlight mark {
  color: transparent;
}
mark {
  border-radius: var(--app-space-1);
  color: var(--theme-text);
  background: color-mix(in srgb, var(--el-color-warning) 30%, var(--theme-surface));
}
@media (max-height: 450px) {
  .memo-workspace {
    --app-scroll-min-height: 144px;
  }
}
@media (max-width: 680px) and (orientation: portrait), (max-width: 520px) {
  .memo-workspace--split {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(min-content, 1fr);
  }
  .memo-workspace--split .memo-list .app-scroll-panel__body {
    flex: 0 1 auto;
    height: auto;
    min-height: 0;
    max-height: 144px;
  }
}
</style>
