<template>
  <aside
    class="signature-history app-panel app-scroll-panel"
    aria-labelledby="signature-history-heading"
  >
    <header class="app-toolbar app-panel__toolbar">
      <h2 id="signature-history-heading">签名历史</h2>
      <el-button
        text
        :icon="sortOrder === 'desc' ? SortDown : SortUp"
        :aria-label="`签名时间排序，当前${sortLabel}，切换为${nextSortLabel}`"
        :title="`切换为${nextSortLabel}`"
        @click="toggleSort"
      >
        {{ sortLabel }}
      </el-button>
    </header>
    <div
      ref="historyBody"
      class="app-scroll-panel__body"
      role="region"
      aria-label="签名记录"
      :aria-busy="historyLoading"
      tabindex="0"
    >
      <ul v-if="records.length" class="signature-history-list">
        <li v-for="record in records" :key="record.id" :data-signature-id="record.id">
          <el-button
            text
            class="signature-record"
            data-signature-preview
            :title="record.name"
            :aria-label="`查看签名 ${record.name}`"
            :disabled="deletion?.id === record.id"
            @click="openPreview(record)"
          >
            <span class="signature-record-name">{{ record.name }}</span>
          </el-button>
          <el-tooltip
            v-if="canEdit"
            content="重命名"
            :disabled="historyActionsLocked"
            :trigger-keys="[]"
            :popper-options="viewportPopperOptions"
          >
            <el-button
              v-edit-access="'signPad'"
              class="app-icon-button"
              :icon="Edit"
              :aria-label="`重命名签名 ${record.name}`"
              :disabled="historyActionsLocked"
              @click="openRename(record)"
            />
          </el-tooltip>
          <el-tooltip
            v-if="canEdit"
            content="删除签名"
            :disabled="historyActionsLocked"
            :trigger-keys="[]"
            :popper-options="viewportPopperOptions"
          >
            <el-button
              v-edit-access="'signPad'"
              class="app-icon-button"
              :icon="Delete"
              :aria-label="`删除签名 ${record.name}`"
              :loading="deletion?.id === record.id && deletion.confirmed"
              :disabled="historyActionsLocked"
              @click="confirmDelete(record)"
            />
          </el-tooltip>
        </li>
      </ul>
      <div v-if="historyFailure" class="signature-history-state">
        <span role="status">签名历史加载失败</span>
        <el-button text @click="loadHistory(historyFailure === 'more')">重试</el-button>
      </div>
      <p v-else-if="!records.length" class="signature-history-state" role="status">
        {{ historyLoading ? '正在加载签名历史…' : '暂无签名记录' }}
      </p>
      <div v-else-if="nextCursor !== null" class="signature-history-state">
        <el-button text :loading="historyLoading" @click="loadHistory(true)">加载更多</el-button>
      </div>
    </div>
  </aside>

  <el-dialog
    v-model="previewVisible"
    class="signature-preview-dialog app-dialog--custom-header"
    data-signature-preview-dialog
    title="签名预览"
    width="760"
    :show-close="false"
    append-to-body
    @close="stopPreviewRequest"
    @closed="clearPreview"
  >
    <template #header="{ titleId }">
      <header class="app-dialog-header">
        <h2 :id="titleId" class="app-dialog-title">签名预览</h2>
        <el-tooltip content="关闭签名预览" :trigger-keys="[]">
          <el-button
            class="app-icon-button"
            data-signature-preview-close
            :icon="Close"
            aria-label="关闭签名预览"
            @click="previewVisible = false"
          />
        </el-tooltip>
      </header>
    </template>
    <p v-if="previewRecord" class="signature-preview-name">{{ previewRecord.name }}</p>
    <div v-if="previewImage" class="preview-image">
      <img :src="previewImage.url" alt="已保存的签名" />
    </div>
    <p v-else-if="previewLoading" class="app-loading-state" role="status">正在读取签名…</p>
    <div v-else-if="previewFailed" class="signature-history-state">
      <span role="status">签名图片加载失败</span>
      <el-button text @click="loadPreview()">重试</el-button>
    </div>
    <template v-if="previewImage && previewRecord" #footer>
      <el-button
        tag="a"
        :icon="Download"
        :href="previewImage.url"
        :download="signatureFileName(previewRecord.name)"
      >
        下载 PNG
      </el-button>
      <el-button type="primary" :icon="CopyDocument" :loading="copying" @click="copySignatureImage">
        复制图片
      </el-button>
    </template>
  </el-dialog>

  <el-dialog
    v-model="renameVisible"
    title="重命名签名"
    width="460"
    :close-on-click-modal="!renaming"
    :close-on-press-escape="!renaming"
    :show-close="!renaming"
    destroy-on-close
    append-to-body
  >
    <form class="app-form" @submit.prevent="saveName">
      <div class="app-form-row">
        <label for="signature-history-name">签名名称</label>
        <el-input
          id="signature-history-name"
          v-model="draftName"
          aria-label="签名名称"
          maxlength="80"
          :disabled="renaming"
        />
      </div>
    </form>
    <template #footer>
      <el-button :disabled="renaming" @click="renameVisible = false">取消</el-button>
      <el-button
        v-edit-access="'signPad'"
        type="primary"
        :disabled="!draftName.trim()"
        :loading="renaming"
        @click="saveName"
      >
        确认
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue';
import {
  Close,
  CopyDocument,
  Delete,
  Download,
  Edit,
  SortDown,
  SortUp,
} from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { onBeforeRouteLeave } from 'vue-router';
import {
  deleteSignature,
  getSignatureImage,
  getSignatures,
  renameSignature,
  type SignatureOrder,
  type SignatureRecord,
} from '@/api/signatures';
import { copyPng } from '@/utils/clipboard';
import { showErrorMessage } from '@/utils/errors';
import { useFeatureAccess } from '@/utils/featureAccess';
import { viewportPopperOptions } from '@/utils/ui';

const props = defineProps<{ saved: SignatureRecord | null }>();
const { canEdit } = useFeatureAccess('signPad');
const records = ref<SignatureRecord[]>([]);
const sortOrder = ref<SignatureOrder>('desc');
const sortLabel = computed(() => (sortOrder.value === 'desc' ? '最新优先' : '最早优先'));
const nextSortLabel = computed(() => (sortOrder.value === 'desc' ? '最早优先' : '最新优先'));
const nextCursor = ref<string | null>(null);
const historyBody = ref<HTMLElement | null>(null);
const historyLoading = ref(true);
const historyFailure = ref<'first' | 'more' | null>(null);
const deletion = ref<{ id: number; confirmed: boolean } | null>(null);
const historyActionsLocked = computed(() => historyLoading.value || deletion.value !== null);
let historyRequest: AbortController | undefined;

async function loadHistory(append = false) {
  if (append && (historyLoading.value || nextCursor.value === null)) return;
  historyRequest?.abort();
  const request = new AbortController();
  historyRequest = request;
  historyLoading.value = true;
  historyFailure.value = null;
  try {
    const result = await getSignatures(
      sortOrder.value,
      append ? nextCursor.value : null,
      request.signal,
    );
    if (request.signal.aborted) return;
    records.value = append ? [...records.value, ...result.items] : result.items;
    nextCursor.value = result.nextCursor;
  } catch (error) {
    if (!request.signal.aborted) {
      historyFailure.value = append ? 'more' : 'first';
      showErrorMessage(error, '签名历史加载失败，请重试');
    }
  } finally {
    if (historyRequest === request) historyLoading.value = false;
  }
}

function toggleSort() {
  sortOrder.value = sortOrder.value === 'desc' ? 'asc' : 'desc';
  records.value = [];
  nextCursor.value = null;
  historyBody.value?.scrollTo({ top: 0 });
  void loadHistory();
}

watch(
  () => props.saved,
  (record) => {
    if (!record) return;
    historyBody.value?.scrollTo({ top: 0 });
    void loadHistory();
  },
);

const previewVisible = ref(false);
const previewRecord = ref<SignatureRecord | null>(null);
const previewImage = shallowRef<{ blob: Blob; url: string } | null>(null);
const previewLoading = ref(false);
const previewFailed = ref(false);
const copying = ref(false);
let previewRequest: AbortController | undefined;

function stopPreviewRequest() {
  previewRequest?.abort();
  previewRequest = undefined;
}

function clearPreview() {
  stopPreviewRequest();
  if (previewImage.value) URL.revokeObjectURL(previewImage.value.url);
  previewImage.value = null;
  previewRecord.value = null;
}

async function loadPreview() {
  const record = previewRecord.value;
  if (!record) return;
  stopPreviewRequest();
  const request = new AbortController();
  previewRequest = request;
  previewLoading.value = true;
  previewFailed.value = false;
  try {
    const blob = await getSignatureImage(record.id, request.signal);
    if (!request.signal.aborted) previewImage.value = { blob, url: URL.createObjectURL(blob) };
  } catch (error) {
    if (!request.signal.aborted) {
      previewFailed.value = true;
      showErrorMessage(error, '签名图片加载失败，请重试');
    }
  } finally {
    if (previewRequest === request) previewLoading.value = false;
  }
}

function openPreview(record: SignatureRecord) {
  clearPreview();
  previewRecord.value = record;
  previewVisible.value = true;
  void loadPreview();
}

function signatureFileName(name: string) {
  const safeName = name
    .replace(/[<>:"/\\|?*]/g, '-')
    .replace(/\.png$/i, '')
    .replace(/[.\s]+$/, '');
  return `签名-${safeName || '图片'}.png`;
}

async function copySignatureImage() {
  const image = previewImage.value;
  if (!image || copying.value) return;
  copying.value = true;
  // Keep the clipboard write in the click handler by reusing the loaded PNG.
  const copied = await copyPng(image.blob);
  copying.value = false;
  if (!previewVisible.value || previewImage.value !== image) return;
  if (copied) ElMessage.success('签名图片已复制');
  else ElMessage.warning('未能复制图片，可使用「下载 PNG」。');
}

const renameVisible = ref(false);
const renaming = ref(false);
const draftName = ref('');
let renameRecord: SignatureRecord | null = null;
let active = true;

function openRename(record: SignatureRecord) {
  if (!canEdit.value || historyActionsLocked.value || renaming.value) return;
  renameRecord = record;
  draftName.value = record.name;
  renameVisible.value = true;
}

async function saveName() {
  if (!canEdit.value || renaming.value || !renameRecord) return;
  const name = draftName.value.trim();
  if (!name) return;
  if (name === renameRecord.name) {
    renameVisible.value = false;
    return;
  }
  renaming.value = true;
  try {
    const saved = await renameSignature(renameRecord.id, name);
    if (!active) return;
    records.value = records.value.map((item) => (item.id === saved.id ? saved : item));
    renameVisible.value = false;
    ElMessage.success('签名名称已更新');
  } catch (error) {
    if (active) showErrorMessage(error, '重命名失败，请重试');
  } finally {
    renaming.value = false;
  }
}

async function confirmDelete(record: SignatureRecord) {
  if (!canEdit.value || historyActionsLocked.value || renaming.value) return;
  deletion.value = { id: record.id, confirmed: false };
  try {
    const confirmed = await ElMessageBox.confirm(
      `确定删除签名「${record.name}」吗？删除后无法恢复。`,
      '删除签名',
      {
        type: 'warning',
        confirmButtonText: '删除',
        cancelButtonText: '取消',
        confirmButtonClass: 'el-button--danger',
      },
    ).catch(() => false);
    if (confirmed !== 'confirm' || !active || !canEdit.value) return;
    deletion.value.confirmed = true;
    await deleteSignature(record.id);
    if (!active) return;
    records.value = records.value.filter((item) => item.id !== record.id);
    if (historyLoading.value || (!records.value.length && nextCursor.value !== null)) {
      void loadHistory();
    }
    ElMessage.success('签名已删除');
  } catch (error) {
    if (active) showErrorMessage(error, '删除签名失败，请重试');
  } finally {
    deletion.value = null;
  }
}

onMounted(() => void loadHistory());
onBeforeRouteLeave((to) => to.name === 'login' || !deletion.value || deletion.value.confirmed);
onDeactivated(() => {
  previewVisible.value = false;
  renameVisible.value = false;
  clearPreview();
});
onBeforeUnmount(() => {
  active = false;
  historyRequest?.abort();
  clearPreview();
});
</script>

<style scoped>
.signature-history {
  --app-scroll-min-height: 0px;
  min-height: 0;
}
.signature-history h2 {
  margin: 0;
  color: var(--theme-text);
  font-size: var(--app-font-body-size);
  font-weight: 600;
}
.signature-history-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.signature-history-list li {
  display: flex;
  align-items: center;
  gap: var(--app-space-1);
  min-width: 0;
  padding: var(--app-space-1) var(--app-space-2);
  padding-inline-end: var(--app-space-1);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.signature-record {
  --app-button-padding: var(--app-space-1);
  flex: 1;
  justify-content: flex-start;
  min-width: 0;
}
.signature-record :deep(span) {
  min-width: 0;
}
.signature-record-name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.signature-history-state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--app-space-1);
  margin: 0;
  padding: var(--app-space-2);
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
}
:global(.signature-preview-dialog .el-dialog__body) {
  display: flex;
  flex-direction: column;
}
.signature-preview-name {
  flex-shrink: 0;
  margin: 0 0 var(--app-space-2);
  color: var(--theme-muted);
  overflow-wrap: anywhere;
}
.preview-image {
  display: flex;
  min-height: 0;
  border-radius: var(--app-radius-control);
  background: #fff;
}
.preview-image img {
  display: block;
  width: 100%;
  height: auto;
  min-height: 0;
  max-height: calc(var(--app-height) - 160px);
  object-fit: contain;
}
</style>
