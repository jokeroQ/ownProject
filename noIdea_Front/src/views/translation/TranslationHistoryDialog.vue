<template>
  <el-dialog
    :model-value="modelValue"
    title="翻译历史"
    width="760"
    destroy-on-close
    :close-on-click-modal="!clearing"
    :close-on-press-escape="!clearing"
    :show-close="!clearing"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div class="app-toolbar">
      <p class="app-form-help">仅自己可见，保留最近 {{ limit }} 条，超出后覆盖最早记录。</p>
      <div class="app-toolbar__actions">
        <el-tooltip content="刷新历史" :trigger-keys="[]"
          ><el-button
            class="app-icon-button"
            :icon="Refresh"
            aria-label="刷新翻译历史"
            :disabled="loading || clearing"
            @click="load"
        /></el-tooltip>
        <el-tooltip content="清空历史" :trigger-keys="[]"
          ><el-button
            class="app-icon-button"
            :icon="Delete"
            aria-label="清空翻译历史"
            :disabled="!canEdit || !items.length || loading || clearing"
            @click="clear"
        /></el-tooltip>
      </div>
    </div>
    <div v-if="loading" class="app-loading-state" role="status">正在读取翻译历史…</div>
    <div v-else-if="error" class="app-empty" role="alert">
      <p>{{ error }}</p>
      <el-button @click="load">重试</el-button>
    </div>
    <div v-else-if="!items.length" class="app-empty">
      <p class="app-empty__title">暂无翻译历史</p>
      <p class="app-empty__description">成功翻译后会自动保存在这里。</p>
    </div>
    <ul v-else class="translation-history" aria-label="翻译历史列表">
      <li v-for="item in items" :key="item.id" class="translation-history__item">
        <div class="translation-history__content">
          <p class="app-form-help">
            {{ language(item.source) }} → {{ language(item.target) }} ·
            {{ new Date(item.createdAt).toLocaleString('zh-CN') }}
          </p>
          <p class="app-table__preview">{{ item.original }}</p>
          <p class="app-table__preview translation-history__result">{{ item.translated }}</p>
        </div>
        <el-tooltip content="查看并恢复记录" :trigger-keys="[]"
          ><el-button
            class="app-icon-button"
            :icon="DocumentCopy"
            :aria-label="`查看翻译记录 ${item.id}`"
            @click="$emit('restore', item)"
        /></el-tooltip>
      </li>
    </ul>
    <template #footer
      ><el-button :disabled="clearing" @click="$emit('update:modelValue', false)"
        >关闭</el-button
      ></template
    >
  </el-dialog>
</template>
<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import { Delete, DocumentCopy, Refresh } from '@element-plus/icons-vue';
import {
  clearTranslationHistory,
  getTranslationHistory,
  type TranslationHistoryItem,
  type TranslationLanguage,
} from '@/api/translation';
import { getErrorMessage } from '@/utils/errors';
const props = defineProps<{
  modelValue: boolean;
  languages: TranslationLanguage[];
  canEdit: boolean;
}>();
defineEmits<{ 'update:modelValue': [value: boolean]; restore: [item: TranslationHistoryItem] }>();
const items = ref<TranslationHistoryItem[]>([]),
  limit = ref(50),
  loading = ref(false),
  clearing = ref(false),
  error = ref('');
let controller: AbortController | undefined;
const language = (code: string) => props.languages.find((item) => item.code === code)?.name || code;
async function load() {
  controller?.abort();
  const request = new AbortController();
  controller = request;
  loading.value = true;
  error.value = '';
  try {
    const data = await getTranslationHistory(request.signal);
    if (!request.signal.aborted) {
      items.value = data.items;
      limit.value = data.limit;
    }
  } catch (cause) {
    if (!request.signal.aborted) error.value = getErrorMessage(cause, '翻译历史读取失败');
  } finally {
    if (controller === request) loading.value = false;
  }
}
async function clear() {
  if (!props.canEdit || clearing.value) return;
  try {
    await ElMessageBox.confirm('将删除当前账号的全部翻译历史，此操作无法撤销。', '清空翻译历史', {
      type: 'warning',
      confirmButtonText: '清空',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  if (!props.modelValue) return;
  clearing.value = true;
  error.value = '';
  try {
    await clearTranslationHistory();
    items.value = [];
  } catch (cause) {
    error.value = getErrorMessage(cause, '清空历史失败，记录已保留');
  } finally {
    clearing.value = false;
  }
}
watch(
  () => props.modelValue,
  (visible) => {
    controller?.abort();
    if (visible) void load();
    else items.value = [];
  },
);
onBeforeUnmount(() => controller?.abort());
</script>
<style scoped>
.translation-history {
  list-style: none;
  padding: 0;
  margin: var(--app-space-3) 0 0;
}
.translation-history__item {
  display: flex;
  align-items: center;
  gap: var(--app-space-3);
  padding: var(--app-space-4) 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.translation-history__item:last-child {
  border-bottom: 0;
}
.translation-history__content {
  flex: 1;
  min-width: 0;
}
.translation-history__content p {
  margin: 0 0 var(--app-space-2);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.translation-history__result {
  color: var(--theme-muted);
}
</style>
