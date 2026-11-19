<template>
  <div
    class="translation-page app-page app-page--workspace app-page--workspace-scrollable"
    tabindex="0"
    aria-label="文本翻译页面"
  >
    <div class="app-page__content app-page__content--workspace translation-content">
      <header class="app-page__header translation-header">
        <PageBackButton @click="goBack" />
        <div class="app-page__heading">
          <h1 class="app-page__title">文本翻译</h1>
          <FeatureAccessHint />
          <p class="app-page__description">选择两种语言，翻译一段文字。</p>
        </div>
        <div class="app-toolbar__actions translation-actions">
          <el-tooltip content="翻译历史" :trigger-keys="[]"
            ><el-button
              class="app-icon-button"
              :icon="Clock"
              aria-label="翻译历史"
              :disabled="loading"
              @click="historyOpen = true"
          /></el-tooltip>
          <el-tooltip content="清空内容" :trigger-keys="[]"
            ><el-button
              class="app-icon-button"
              :icon="Delete"
              aria-label="清空内容"
              :disabled="!text && !result && !error"
              @click="clear"
          /></el-tooltip>
          <el-tooltip v-if="translating" content="停止翻译" :trigger-keys="[]"
            ><el-button class="app-icon-button" :icon="Close" aria-label="停止翻译" @click="stop"
          /></el-tooltip>
          <el-button
            type="primary"
            :icon="Position"
            :loading="translating"
            :disabled="!canTranslate"
            @click="translate"
            >{{ translating ? '翻译中' : '翻译' }}</el-button
          >
        </div>
      </header>
      <div v-if="loading" class="app-loading-state" role="status">正在准备翻译…</div>
      <div v-else-if="setupError" class="app-panel translation-setup-error" role="alert">
        {{ setupError }}<el-button text @click="loadLanguages">重试</el-button>
      </div>
      <template v-else>
        <section class="app-panel translation-language-panel" aria-label="翻译语言设置">
          <form class="app-form translation-languages" @submit.prevent="translate">
            <div class="app-form-row">
              <label for="translation-source">源语言</label
              ><el-select id="translation-source" v-model="source" aria-label="源语言"
                ><el-option
                  v-for="language in languages"
                  :key="language.code"
                  :label="language.name"
                  :value="language.code"
              /></el-select>
            </div>
            <el-tooltip content="交换语言" :trigger-keys="[]"
              ><el-button
                class="app-icon-button translation-swap"
                :icon="Switch"
                aria-label="交换语言"
                @click="swap"
            /></el-tooltip>
            <div class="app-form-row">
              <label for="translation-target">目标语言</label
              ><el-select id="translation-target" v-model="target" aria-label="目标语言"
                ><el-option
                  v-for="language in languages"
                  :key="language.code"
                  :label="language.name"
                  :value="language.code"
              /></el-select>
            </div>
          </form>
          <p v-if="source === target" class="app-form-help translation-language-hint">
            请选择不同的源语言和目标语言。
          </p>
        </section>
        <div class="translation-editors">
          <section class="app-panel translation-editor" aria-label="原文区域">
            <div class="app-toolbar app-panel__toolbar">
              <label for="translation-input" class="translation-section-title">原文</label
              ><span class="app-form-help">{{ text.length }} / {{ maxLength }}</span>
            </div>
            <div class="translation-input-body">
              <textarea
                id="translation-input"
                v-model="text"
                :readonly="!canEdit"
                class="app-textarea translation-textarea"
                :maxlength="maxLength"
                aria-label="待翻译原文"
                placeholder="输入或粘贴要翻译的文字"
                @keydown="onKeydown"
              />
            </div>
          </section>
          <section
            class="app-panel translation-editor"
            aria-label="译文区域"
            :aria-busy="translating"
          >
            <div class="app-toolbar app-panel__toolbar">
              <label for="translation-output" class="translation-section-title">译文</label
              ><el-tooltip content="复制译文" :trigger-keys="[]"
                ><el-button
                  class="app-icon-button"
                  :icon="CopyDocument"
                  aria-label="复制译文"
                  :disabled="!result || translating"
                  @click="copy"
              /></el-tooltip>
            </div>
            <div class="translation-output-body">
              <div v-if="translating" class="app-loading-state" role="status">
                <el-icon class="is-loading"><Loading /></el-icon>正在翻译，请稍候…
              </div>
              <div v-else-if="error" class="translation-result-state" role="alert">
                <p>{{ error }}</p>
                <el-button :disabled="!canTranslate" @click="translate">重试翻译</el-button>
              </div>
              <textarea
                v-else-if="result"
                id="translation-output"
                class="app-textarea translation-textarea"
                :value="result"
                readonly
                aria-label="翻译结果"
              />
              <div v-else class="translation-result-state">
                <el-icon class="translation-empty-icon"><Document /></el-icon>
                <p>{{ stopped ? '翻译已停止，原文已保留。' : '译文将在这里显示' }}</p>
              </div>
            </div>
          </section>
        </div>
        <div class="translation-footnotes">
          <p v-if="text.length > maxLength" class="translation-length-error" role="alert">
            原文超过{{ maxLength }}字，请缩短后再翻译；内容已完整保留。
          </p>
          <p class="app-form-help">
            单次最多{{ maxLength }}字，支持多行；按 Ctrl / ⌘ + Enter 翻译。
          </p>
          <p class="app-form-help">
            文本会发送至 MyMemory 在线翻译；成功后仅为当前账号保留最近50条历史，可随时清空。
          </p>
        </div>
      </template>
      <TranslationHistoryDialog
        v-model="historyOpen"
        :languages="languages"
        :can-edit="canEdit"
        @restore="restoreHistory"
      />
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  Close,
  Clock,
  CopyDocument,
  Delete,
  Document,
  Loading,
  Position,
  Switch,
} from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import PageBackButton from '@/components/navigation/PageBackButton.vue';
import {
  getTranslationLanguages,
  translateText,
  type TranslationLanguage,
  type TranslationHistoryItem,
} from '@/api/translation';
import { getErrorMessage } from '@/utils/errors';
import { copyText } from '@/utils/clipboard';
import TranslationHistoryDialog from './TranslationHistoryDialog.vue';
import FeatureAccessHint from '@/components/permissions/FeatureAccessHint.vue';
import { useFeatureAccess } from '@/utils/featureAccess';
defineOptions({ name: 'TextTranslationPage' });
const route = useRoute(),
  router = useRouter();
const { canEdit } = useFeatureAccess('translation');
const historyOpen = ref(false);
const source = ref('zh-CN'),
  target = ref('en'),
  text = ref(''),
  result = ref('');
const languages = ref<TranslationLanguage[]>([]),
  maxLength = ref(1000),
  loading = ref(true),
  setupError = ref('');
const translating = ref(false),
  error = ref(''),
  stopped = ref(false);
let active = true,
  generation = 0,
  controller: AbortController | undefined,
  setupController: AbortController | undefined;
const canTranslate = computed(
  () =>
    !loading.value &&
    !setupError.value &&
    canEdit.value &&
    !!text.value.trim() &&
    text.value.length <= maxLength.value &&
    source.value !== target.value &&
    !translating.value,
);
function invalidate() {
  generation++;
  controller?.abort();
  controller = undefined;
  translating.value = false;
  result.value = '';
  error.value = '';
  stopped.value = false;
}
watch([text, source, target], invalidate, { flush: 'sync' });
async function loadLanguages() {
  setupController?.abort();
  const request = new AbortController();
  setupController = request;
  loading.value = true;
  setupError.value = '';
  try {
    const data = await getTranslationLanguages(request.signal);
    if (!active || request.signal.aborted) return;
    languages.value = data.languages;
    maxLength.value = data.maxLength;
  } catch (cause) {
    if (active && !request.signal.aborted)
      setupError.value = getErrorMessage(cause, '读取语言列表失败，请重试');
  } finally {
    if (setupController === request) loading.value = false;
  }
}
async function translate() {
  if (!canTranslate.value) return;
  invalidate();
  const version = generation,
    request = new AbortController();
  controller = request;
  translating.value = true;
  try {
    const data = await translateText(
      { text: text.value, source: source.value, target: target.value },
      request.signal,
    );
    if (active && generation === version && !request.signal.aborted) {
      result.value = data.text;
      if (data.historySaved === false)
        ElMessage.warning('译文已生成，但历史保存失败，请先复制需要保留的内容。');
    }
  } catch (cause) {
    if (active && generation === version && !request.signal.aborted)
      error.value = getErrorMessage(cause, '翻译失败，请稍后重试');
  } finally {
    if (controller === request) {
      controller = undefined;
      translating.value = false;
    }
  }
}
function clear() {
  invalidate();
  text.value = '';
}
function restoreHistory(item: TranslationHistoryItem) {
  invalidate();
  source.value = item.source;
  target.value = item.target;
  text.value = item.original;
  result.value = item.translated;
  historyOpen.value = false;
}
function stop() {
  invalidate();
  stopped.value = true;
}
function swap() {
  const previousSource = source.value,
    previousResult = result.value;
  source.value = target.value;
  target.value = previousSource;
  if (previousResult) text.value = previousResult;
}
async function copy() {
  if (!result.value) return;
  if (await copyText(result.value)) ElMessage.success('译文已复制');
  else ElMessage.warning('复制失败，请在译文框中手动选择并复制');
}
function onKeydown(event: KeyboardEvent) {
  if (!event.isComposing && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    void translate();
  }
}
function goBack() {
  void router.push({
    path: '/home',
    query:
      typeof route.query.fromCategory === 'string' ? { category: route.query.fromCategory } : {},
  });
}
onMounted(() => {
  void loadLanguages();
});
onBeforeUnmount(() => {
  active = false;
  invalidate();
  setupController?.abort();
});
</script>
<style scoped>
.translation-page {
  --translation-textarea-min-height: 120px;
  --translation-toolbar-height: calc(var(--app-button-height) + 2 * var(--app-space-4));
  --translation-editor-padding: var(--app-space-4);
  --translation-panel-min-height: calc(
    var(--translation-textarea-min-height) + var(--translation-toolbar-height) + 2 *
      var(--translation-editor-padding) + 2px
  );
}
.translation-language-panel {
  flex-shrink: 0;
  padding: var(--app-space-5);
}
.translation-languages {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--app-button-height) minmax(0, 1fr);
  align-items: center;
  gap: var(--app-space-5);
}
.translation-language-hint {
  margin-top: var(--app-space-3);
}
.translation-editors {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: minmax(var(--translation-panel-min-height), 1fr);
  gap: var(--app-space-5);
  min-height: var(--translation-panel-min-height);
}
.translation-editor {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.translation-editor .app-panel__toolbar {
  flex-shrink: 0;
  height: var(--translation-toolbar-height);
  min-height: var(--translation-toolbar-height);
}
.translation-section-title {
  margin: 0;
  color: var(--theme-text);
  font-size: var(--app-font-body-size);
  font-weight: 600;
}
.translation-input-body,
.translation-output-body {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: var(--translation-editor-padding);
}
.translation-textarea {
  width: 100%;
  height: 100%;
  min-height: var(--translation-textarea-min-height);
  resize: none;
  overflow-y: auto;
  line-height: 1.85;
}
.translation-output-body > .app-loading-state,
.translation-result-state {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: safe center;
  flex-direction: column;
  gap: var(--app-space-3);
  min-width: 0;
  min-height: var(--translation-textarea-min-height);
  padding: var(--app-space-3);
  overflow-y: auto;
  text-align: center;
  color: var(--theme-muted);
}
.translation-result-state p {
  margin: 0;
  overflow-wrap: anywhere;
}
.translation-result-state > * {
  flex-shrink: 0;
}
.translation-result-state[role='alert'] {
  color: var(--el-color-danger);
}
.translation-empty-icon {
  font-size: 28px;
  color: var(--theme-muted);
}
.translation-footnotes {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  gap: var(--app-space-2);
}
.translation-length-error {
  margin: 0;
  color: var(--el-color-danger);
  font-size: var(--app-font-caption-size);
}
.translation-setup-error {
  padding: var(--app-space-5);
  color: var(--el-color-danger);
}
@media (max-width: 700px) {
  .translation-page {
    --translation-toolbar-height: calc(var(--app-button-height) + 2 * var(--app-space-2));
    --translation-editor-padding: var(--app-space-3);
  }
  .translation-content {
    gap: var(--app-space-3);
  }
  .translation-header {
    flex-wrap: wrap;
  }
  .translation-actions {
    margin-left: auto;
  }
  .translation-languages {
    grid-template-columns: minmax(0, 1fr) var(--app-button-height);
    column-gap: var(--app-space-2);
    row-gap: var(--app-space-3);
  }
  .translation-languages > .app-form-row {
    grid-column: 1;
  }
  .translation-swap {
    grid-column: 2;
    grid-row: 1 / 3;
  }
  .translation-editors {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: repeat(2, minmax(var(--translation-panel-min-height), 1fr));
    gap: var(--app-space-3);
    min-height: calc(2 * var(--translation-panel-min-height) + var(--app-space-3));
  }
  .translation-editor .app-panel__toolbar {
    padding: var(--app-space-2) var(--app-space-3);
  }
  .translation-language-panel {
    padding: var(--app-space-3);
  }
}
@media (max-height: 500px) and (min-width: 701px) {
  .translation-page {
    --translation-toolbar-height: calc(var(--app-button-height) + 2 * var(--app-space-2));
    --translation-editor-padding: var(--app-space-3);
  }
  .translation-content {
    gap: var(--app-space-3);
  }
  .translation-header .app-page__description {
    display: none;
  }
  .translation-language-panel {
    padding: var(--app-space-3);
  }
  .translation-editor .app-panel__toolbar {
    padding: var(--app-space-2) var(--app-space-3);
  }
}
</style>
