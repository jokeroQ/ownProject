<template>
  <div class="question-page app-page app-page--contained" tabindex="0" aria-label="自定义刷题页面">
    <div class="app-page__content app-page__content--contained">
      <header class="app-page__header question-header">
        <PageBackButton @click="goBack" />
        <div class="app-page__heading">
          <h1 class="app-page__title">自定义刷题</h1>
          <FeatureAccessHint />
          <p class="app-page__description">把想掌握的知识整理成题，先思考，再展开答案。</p>
        </div>
        <div class="app-toolbar__actions question-header-actions">
          <el-tooltip content="刷新题库" :trigger-keys="[]"
            ><el-button
              class="app-icon-button"
              :icon="Refresh"
              aria-label="刷新题库"
              :disabled="loading"
              @click="refresh"
          /></el-tooltip>
          <el-button :icon="FolderOpened" @click="categoryVisible = true">管理分类</el-button>
          <el-button v-edit-access="'questions'" :icon="Upload" @click="openImport"
            >导入题库</el-button
          >
          <el-button v-edit-access="'questions'" type="primary" :icon="Plus" @click="openEditor()"
            >新增题目</el-button
          >
        </div>
      </header>

      <section class="app-panel app-scroll-panel" aria-label="我的题库">
        <div class="app-toolbar app-panel__toolbar">
          <nav class="app-tabs" aria-label="题库视图">
            <button type="button" :aria-pressed="tab === 'practice'" @click="tab = 'practice'">
              开始刷题
            </button>
            <button type="button" :aria-pressed="tab === 'manage'" @click="tab = 'manage'">
              题库管理
            </button>
          </nav>
          <div class="question-scope">
            <label for="question-scope">题目范围</label>
            <el-select
              id="question-scope"
              v-model="scope"
              aria-label="题目范围"
              placeholder="全部分类（可多选）"
              multiple
              clearable
              filterable
              collapse-tags
              collapse-tags-tooltip
              fit-input-width
              :disabled="loading"
              @change="changeScope"
            >
              <el-option
                v-for="category in categories"
                :key="category.id"
                :label="`${category.name}（${category.count}）`"
                :value="category.id"
              />
            </el-select>
          </div>
        </div>
        <div v-if="error" class="question-status" role="alert">
          {{ error }}<el-button text @click="refresh">重试</el-button>
        </div>
        <div v-if="loading && !ready" class="app-loading-state" role="status">正在读取题库…</div>

        <template v-else-if="ready">
          <div v-if="tab === 'practice'" class="practice-area app-scroll-panel">
            <div class="app-toolbar">
              <p class="question-muted">{{ scopeName }} · {{ scopeCount }} 道题</p>
              <div class="app-toolbar__actions">
                <el-switch
                  v-model="randomOrder"
                  aria-label="随机顺序"
                  active-text="随机顺序"
                  :disabled="practiceLoading"
                />
                <el-button
                  :icon="RefreshRight"
                  :disabled="!scopeCount || practiceLoading"
                  @click="startPractice"
                  >{{ session.length ? '重新开始' : '开始刷题' }}</el-button
                >
              </div>
            </div>
            <div
              ref="practiceViewport"
              class="practice-scroll app-scroll-panel__body"
              tabindex="0"
              role="region"
              aria-label="练习内容滚动区域"
            >
              <div v-if="practiceLoading" class="app-loading-state" role="status">
                正在准备题目…
              </div>
              <div v-else-if="practiceError" class="question-status" role="alert">
                {{ practiceError }}<el-button text @click="retryPractice">重试</el-button>
              </div>
              <article v-else-if="current" class="practice-question" aria-label="当前练习题目">
                <div class="app-toolbar">
                  <p class="question-muted" aria-live="polite">
                    第 {{ position + 1 }} / {{ session.length }} 题 ·
                    {{ categoryName(current.categoryId) }}
                  </p>
                  <el-tooltip content="编辑题目与答案" :trigger-keys="[]"
                    ><el-button
                      v-edit-access="'questions'"
                      class="app-icon-button"
                      :icon="Edit"
                      aria-label="编辑当前题目"
                      @click="openEditor(current)"
                  /></el-tooltip>
                </div>
                <h2 class="practice-prompt">{{ current.question }}</h2>
                <el-button
                  :type="revealed ? 'default' : 'primary'"
                  :icon="revealed ? Hide : View"
                  :aria-expanded="revealed"
                  aria-controls="practice-answer"
                  @click="revealed = !revealed"
                  >{{ revealed ? '收起答案' : '展开答案' }}</el-button
                >
                <div
                  v-if="revealed"
                  id="practice-answer"
                  class="practice-answer"
                  aria-label="参考答案"
                >
                  <h3>参考答案</h3>
                  <p v-if="current.answer" class="question-full-text">{{ current.answer }}</p>
                  <template v-else
                    ><p class="question-muted">这道题还没有答案，可以现在补充。</p>
                    <el-button
                      v-edit-access="'questions'"
                      text
                      :icon="Edit"
                      @click="openEditor(current)"
                      >补充答案</el-button
                    ></template
                  >
                </div>
                <div v-if="position === session.length - 1" class="question-muted practice-end">
                  本轮已到最后一题，可以重新开始继续练习。
                </div>
              </article>
              <div v-else-if="!practiceError" class="app-empty">
                <el-icon class="app-empty__icon"><Reading /></el-icon>
                <h2 class="app-empty__title">
                  {{
                    scopeCount
                      ? '准备好开始了吗？'
                      : scope.length
                        ? '所选分类暂无题目'
                        : '题库还是空的'
                  }}
                </h2>
                <p class="app-empty__description">
                  {{
                    scopeCount
                      ? '可选择多个分类，清空选择即可练习全部题目。'
                      : scope.length
                        ? '选择其他分类，或向所选分类添加题目。'
                        : '先新建分类并添加题目，也可以直接导入自己的题库。'
                  }}
                </p>
              </div>
            </div>
            <div v-if="session.length" class="practice-navigation app-table-pagination">
              <el-tooltip content="上一题" :trigger-keys="[]"
                ><el-button
                  class="app-icon-button"
                  :icon="ArrowLeft"
                  aria-label="上一题"
                  :disabled="position <= 0 || practiceLoading"
                  @click="move(-1)"
              /></el-tooltip>
              <span class="question-muted">{{ position + 1 }} / {{ session.length }}</span>
              <el-tooltip content="下一题" :trigger-keys="[]"
                ><el-button
                  class="app-icon-button"
                  :icon="ArrowRight"
                  aria-label="下一题"
                  :disabled="position >= session.length - 1 || practiceLoading"
                  @click="move(1)"
              /></el-tooltip>
            </div>
          </div>

          <div v-else class="question-management app-scroll-panel">
            <div class="app-toolbar question-list-toolbar">
              <span class="question-muted">共 {{ data?.total || 0 }} 道题 · 答案可随时补充</span>
              <form class="app-search question-search" @submit.prevent="search">
                <el-input
                  v-model="searchText"
                  :prefix-icon="Search"
                  placeholder="搜索题目"
                  aria-label="搜索题目"
                  maxlength="120"
                  clearable
                  @clear="search"
                />
                <el-tooltip content="搜索" :trigger-keys="[]"
                  ><el-button
                    class="app-icon-button"
                    :icon="Search"
                    native-type="submit"
                    aria-label="搜索题库"
                /></el-tooltip>
              </form>
            </div>
            <div
              ref="listViewport"
              class="question-list-scroll app-scroll-panel__body"
              tabindex="0"
              role="region"
              aria-label="题库列表滚动区域"
            >
              <div v-if="listLoading" class="app-loading-state" role="status">正在读取题目…</div>
              <div v-else-if="listError" class="question-status" role="alert">
                {{ listError }}<el-button text @click="loadList">重试</el-button>
              </div>
              <ul v-else-if="data?.items.length" class="question-list" aria-label="题目列表">
                <li
                  v-for="item in data.items"
                  :key="item.id"
                  class="question-list-item"
                  :data-question-id="item.id"
                >
                  <div class="question-item-body">
                    <div class="question-item-meta">
                      <span>{{ categoryName(item.categoryId) }}</span
                      ><span>{{ item.answer ? '已有答案' : '待补充答案' }}</span>
                    </div>
                    <h2>{{ item.question }}</h2>
                    <p v-if="item.answer" class="question-answer-preview">{{ item.answer }}</p>
                  </div>
                  <div class="app-toolbar__actions">
                    <el-tooltip content="查看与编辑" :trigger-keys="[]"
                      ><el-button
                        v-edit-access="'questions'"
                        class="app-icon-button"
                        :icon="Edit"
                        :aria-label="`编辑题目：${item.question.slice(0, 30)}`"
                        @click="openEditor(item)"
                    /></el-tooltip>
                    <el-tooltip content="删除题目" :trigger-keys="[]"
                      ><el-button
                        v-edit-access="'questions'"
                        class="app-icon-button"
                        type="danger"
                        :icon="Delete"
                        :aria-label="`删除题目：${item.question.slice(0, 30)}`"
                        :disabled="busy"
                        @click="removeQuestion(item)"
                    /></el-tooltip>
                  </div>
                </li>
              </ul>
              <div v-else class="app-empty">
                <el-icon class="app-empty__icon"><Reading /></el-icon>
                <h2 class="app-empty__title">
                  {{ keyword ? '没有找到匹配的题目' : '还没有题目' }}
                </h2>
                <p class="app-empty__description">
                  {{
                    keyword
                      ? '换个关键词，或清空搜索后再看看。'
                      : '点击新增题目，或导入 Excel、CSV、JSON 题库。'
                  }}
                </p>
              </div>
            </div>
            <div v-if="data?.total" class="question-pagination app-table-pagination">
              <span class="question-muted"
                >共 {{ data.total }} 道 · 第 {{ data.page }} /
                {{ Math.ceil(data.total / data.pageSize) }} 页 · 每页 {{ data.pageSize }} 道</span
              >
              <div class="app-toolbar__actions">
                <el-tooltip content="上一页" :trigger-keys="[]"
                  ><el-button
                    class="app-icon-button"
                    :icon="ArrowLeft"
                    aria-label="上一页"
                    :disabled="page <= 1 || listLoading"
                    @click="turnPage(-1)"
                /></el-tooltip>
                <el-tooltip content="下一页" :trigger-keys="[]"
                  ><el-button
                    class="app-icon-button"
                    :icon="ArrowRight"
                    aria-label="下一页"
                    :disabled="page * data.pageSize >= data.total || listLoading"
                    @click="turnPage(1)"
                /></el-tooltip>
              </div>
            </div>
          </div>
        </template>
      </section>
    </div>

    <el-dialog
      v-model="editorVisible"
      :title="editing ? '编辑题目' : '新增题目'"
      width="620"
      :before-close="closeEditor"
      :close-on-click-modal="false"
      :close-on-press-escape="!saving"
    >
      <form v-edit-access="'questions'" class="app-form" @submit.prevent="saveQuestion">
        <div class="app-form-row app-form-row--action">
          <label for="question-category">所属分类</label
          ><el-select
            id="question-category"
            v-model="draft.categoryId"
            aria-label="所属分类"
            placeholder="请选择分类"
            :disabled="saving"
            ><el-option
              v-for="category in categories"
              :key="category.id"
              :value="category.id"
              :label="category.name"
          /></el-select>
          <el-tooltip content="新建或管理分类" :trigger-keys="[]">
            <el-button
              class="app-icon-button"
              :icon="FolderOpened"
              aria-label="新建或管理分类"
              :disabled="saving"
              @click="categoryVisible = true"
            />
          </el-tooltip>
        </div>
        <div class="app-form-row">
          <label for="question-prompt">题目</label>
          <div class="app-form-field">
            <el-input
              id="question-prompt"
              v-model="draft.question"
              type="textarea"
              :rows="3"
              maxlength="5000"
              aria-label="题目内容"
              aria-describedby="question-prompt-help"
              placeholder="输入简答题题目"
              :disabled="saving"
            />
            <p id="question-prompt-help" class="app-form-help">最多5000字，支持多行文本。</p>
          </div>
        </div>
        <div class="app-form-row">
          <label for="question-answer">答案</label>
          <div class="app-form-field">
            <el-input
              id="question-answer"
              v-model="draft.answer"
              type="textarea"
              :rows="5"
              maxlength="20000"
              aria-label="答案内容"
              aria-describedby="question-answer-help"
              placeholder="填写参考答案"
              :disabled="saving"
            />
            <p id="question-answer-help" class="app-form-help">
              可先留空，之后再补充；最多20000字。
            </p>
          </div>
        </div>
      </form>
      <template #footer
        ><el-button :disabled="saving" @click="closeEditor()">取消</el-button
        ><el-button
          v-edit-access="'questions'"
          type="primary"
          :loading="saving"
          @click="saveQuestion"
          >保存</el-button
        ></template
      >
    </el-dialog>

    <el-dialog
      v-model="categoryVisible"
      title="管理分类"
      width="520"
      append-to-body
      :close-on-click-modal="false"
      :before-close="closeCategories"
    >
      <form v-edit-access="'questions'" class="app-form" @submit.prevent="saveCategory">
        <div class="app-form-row app-form-row--action">
          <label for="category-name">分类名称</label
          ><el-input
            id="category-name"
            v-model="categoryDraft"
            maxlength="40"
            aria-label="分类名称"
            :placeholder="renaming ? '修改分类名称' : '例如：前端、英语、面试'"
            :disabled="categorySaving"
          /><el-tooltip :content="renaming ? '保存名称' : '添加分类'" :trigger-keys="[]"
            ><el-button
              class="app-icon-button"
              :icon="renaming ? Check : Plus"
              native-type="submit"
              :aria-label="renaming ? '保存分类名称' : '添加分类'"
              :loading="categorySaving"
          /></el-tooltip>
        </div>
      </form>
      <div v-if="categories.length" class="category-list-heading">
        <h3>已有分类</h3>
        <span class="app-form-help">{{ categories.length }} / 100</span>
      </div>
      <ul v-if="categories.length" class="category-list" aria-label="分类列表">
        <li v-for="category in categories" :key="category.id">
          <span class="category-name">{{ category.name }}</span
          ><span class="question-muted">{{ category.count }} 题</span
          ><el-tooltip content="重命名" :trigger-keys="[]"
            ><el-button
              v-edit-access="'questions'"
              class="app-icon-button"
              :icon="Edit"
              :aria-label="`重命名分类：${category.name}`"
              :disabled="categorySaving"
              @click="beginRename(category)" /></el-tooltip
          ><el-tooltip content="删除分类及题目" :trigger-keys="[]"
            ><el-button
              v-edit-access="'questions'"
              class="app-icon-button"
              type="danger"
              :icon="Delete"
              :aria-label="`删除分类：${category.name}`"
              :disabled="categorySaving"
              @click="removeCategory(category)"
          /></el-tooltip>
        </li>
      </ul>
      <p v-else class="app-form-help category-empty-help">
        先创建分类，再新增或导入题目。最多100个分类。
      </p>
      <template #footer
        ><el-button v-if="renaming" :disabled="categorySaving" @click="cancelRename"
          >取消修改</el-button
        >
        <el-button :disabled="categorySaving" @click="closeCategories()">完成</el-button></template
      >
    </el-dialog>

    <el-dialog
      v-model="importVisible"
      title="导入题库"
      width="520"
      :close-on-click-modal="false"
      :before-close="closeImport"
      :close-on-press-escape="!importing"
    >
      <form v-edit-access="'questions'" class="app-form" @submit.prevent="upload">
        <div class="app-form-row app-form-row--action">
          <label for="import-category">导入分类</label
          ><el-select
            id="import-category"
            v-model="importCategory"
            aria-label="导入分类"
            placeholder="请选择分类"
            :disabled="importing"
            ><el-option
              v-for="category in categories"
              :key="category.id"
              :value="category.id"
              :label="category.name"
          /></el-select>
          <el-tooltip content="新建或管理分类" :trigger-keys="[]">
            <el-button
              class="app-icon-button"
              :icon="FolderOpened"
              aria-label="新建或管理分类"
              :disabled="importing"
              @click="categoryVisible = true"
            />
          </el-tooltip>
        </div>
        <div class="app-form-row">
          <label for="question-file">题库文件</label>
          <div class="app-form-field">
            <div class="app-form-control app-form-control--flush question-file-control">
              <input
                ref="fileInput"
                type="file"
                hidden
                accept=".xlsx,.csv,.json"
                aria-label="题库文件"
                :disabled="importing"
                @change="chooseFile"
              />
              <el-button
                id="question-file"
                :icon="Upload"
                :disabled="importing"
                @click="fileInput?.click()"
                >选择文件</el-button
              >
              <span class="app-form-help question-file-name" :title="importFile?.name">{{
                importFile?.name || '未选择文件'
              }}</span>
            </div>
            <p class="app-form-help">支持 .xlsx、.csv、.json；最大2MB，每次最多1000题。</p>
          </div>
        </div>
        <div class="app-form-row">
          <label>题库模板</label>
          <div class="app-form-control app-form-control--flush">
            <el-button
              :icon="Download"
              aria-label="CSV 模板"
              :disabled="importing"
              @click="downloadTemplate('csv')"
              >CSV</el-button
            >
            <el-button
              :icon="Download"
              aria-label="JSON 模板"
              :disabled="importing"
              @click="downloadTemplate('json')"
              >JSON</el-button
            >
          </div>
        </div>
        <div class="app-form-row">
          <label>导入说明</label>
          <div class="app-form-field question-import-notes">
            <p class="app-form-help">
              表格只保留一个工作表，列名为“题目”“答案”；答案可留空。CSV / JSON 使用 UTF-8 编码。
            </p>
            <p class="app-form-help">
              同分类相同题目会跳过并保留原答案；任何一行有错均不写入。每个账号最多5000题。
            </p>
          </div>
        </div>
      </form>
      <template #footer
        ><el-button :disabled="importing" @click="closeImport()">取消</el-button
        ><el-button
          v-edit-access="'questions'"
          type="primary"
          :loading="importing"
          :disabled="!importFile || !importCategory"
          @click="upload"
          >导入</el-button
        ></template
      >
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Delete,
  Download,
  Edit,
  FolderOpened,
  Hide,
  Plus,
  Reading,
  Refresh,
  RefreshRight,
  Search,
  Upload,
  View,
} from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import PageBackButton from '@/components/navigation/PageBackButton.vue';
import {
  createQuestion,
  createQuestionCategory,
  deleteQuestion,
  deleteQuestionCategory,
  getPractice,
  getQuestion,
  getQuestionCategories,
  getQuestions,
  importQuestions,
  renameQuestionCategory,
  updateQuestion,
  type QuestionCategory,
  type QuestionInput,
  type QuestionItem,
  type QuestionPage,
} from '@/api/questions';
import { getErrorMessage, showErrorMessage } from '@/utils/errors';
import { useFeatureAccess } from '@/utils/featureAccess';
const { canEdit } = useFeatureAccess('questions');

import FeatureAccessHint from '@/components/permissions/FeatureAccessHint.vue';

defineOptions({ name: 'QuestionBankPage' });
const route = useRoute(),
  router = useRouter();
const practiceViewport = ref<HTMLElement>(),
  listViewport = ref<HTMLElement>();
const tab = ref<'practice' | 'manage'>('practice'),
  scope = ref<number[]>([]);
const categories = ref<QuestionCategory[]>([]),
  ready = ref(false),
  loading = ref(false),
  error = ref('');
const data = ref<QuestionPage | null>(null),
  page = ref(1),
  keyword = ref(''),
  searchText = ref(''),
  listLoading = ref(false),
  listError = ref('');
const session = ref<number[]>([]),
  position = ref(0),
  current = ref<QuestionItem | null>(null),
  revealed = ref(false),
  randomOrder = ref(false),
  practiceLoading = ref(false),
  practiceError = ref('');
const editorVisible = ref(false),
  editing = ref<number | null>(null),
  saving = ref(false),
  busy = ref(false);
const draft = reactive<QuestionInput>({ categoryId: undefined, question: '', answer: '' });
const categoryVisible = ref(false),
  categoryDraft = ref(''),
  renaming = ref<number | null>(null),
  categorySaving = ref(false);
const importVisible = ref(false),
  importing = ref(false),
  importCategory = ref<number>(),
  importFile = ref<File | null>(null),
  fileInput = ref<HTMLInputElement>();
let snapshot = '',
  active = true,
  refreshController: AbortController | undefined,
  listController: AbortController | undefined,
  practiceController: AbortController | undefined;
const dirty = computed(() => editorVisible.value && JSON.stringify(draft) !== snapshot);
const scopeName = computed(() => {
  if (!scope.value.length) return '全部分类';
  if (scope.value.length === 1) return categoryName(scope.value[0]);
  return `已选 ${scope.value.length} 个分类`;
});
const scopeCount = computed(() =>
  categories.value
    .filter((item) => !scope.value.length || scope.value.includes(item.id))
    .reduce((sum, item) => sum + item.count, 0),
);
const defaultCategoryId = computed(() =>
  scope.value.length > 1 ? undefined : (scope.value[0] ?? categories.value[0]?.id),
);
const categoryName = (id: number) =>
  categories.value.find((item) => item.id === id)?.name || '分类已删除';
async function confirm(message: string, title: string, confirmButtonText = '确定') {
  try {
    await ElMessageBox.confirm(message, title, {
      type: 'warning',
      confirmButtonText,
      cancelButtonText: '取消',
    });
    return true;
  } catch {
    return false;
  }
}
function resetPractice() {
  practiceController?.abort();
  session.value = [];
  position.value = 0;
  current.value = null;
  revealed.value = false;
  practiceError.value = '';
  practiceLoading.value = false;
}
async function refresh() {
  refreshController?.abort();
  const request = new AbortController();
  refreshController = request;
  loading.value = true;
  error.value = '';
  try {
    const result = await getQuestionCategories(request.signal);
    if (!active || request.signal.aborted) return;
    categories.value = result;
    ready.value = true;
    const available = new Set(result.map((item) => item.id));
    const remaining = scope.value.filter((id) => available.has(id));
    if (remaining.length !== scope.value.length) {
      scope.value = remaining;
      page.value = 1;
    }
    resetPractice();
    await loadList();
  } catch (cause) {
    if (active && !request.signal.aborted)
      error.value = getErrorMessage(cause, '读取题库失败，请重试');
  } finally {
    if (refreshController === request) loading.value = false;
  }
}
async function loadList() {
  listController?.abort();
  const request = new AbortController();
  listController = request;
  listLoading.value = true;
  listError.value = '';
  try {
    const result = await getQuestions(
      { categoryIds: scope.value, keyword: keyword.value, page: page.value },
      request.signal,
    );
    if (!active || request.signal.aborted) return;
    if (page.value > 1 && !result.items.length) {
      page.value = Math.max(1, Math.ceil(result.total / result.pageSize));
      await loadList();
      return;
    }
    data.value = result;
    listViewport.value?.scrollTo({ top: 0, behavior: 'instant' });
  } catch (cause) {
    if (active && !request.signal.aborted)
      listError.value = getErrorMessage(cause, '读取题目失败，请重试');
  } finally {
    if (listController === request) listLoading.value = false;
  }
}
function changeScope() {
  page.value = 1;
  resetPractice();
  void loadList();
}
function search() {
  keyword.value = searchText.value.trim();
  page.value = 1;
  void loadList();
}
function turnPage(direction: number) {
  if (listLoading.value || !data.value) return;
  const next = data.value.page + direction;
  if (next < 1 || next > Math.ceil(data.value.total / data.value.pageSize)) return;
  page.value = next;
  void loadList();
}
async function startPractice() {
  resetPractice();
  const request = new AbortController();
  practiceController = request;
  practiceLoading.value = true;
  try {
    const { ids } = await getPractice(scope.value, request.signal);
    if (!active || request.signal.aborted) return;
    if (randomOrder.value)
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
    session.value = ids;
    if (!ids.length) {
      practiceError.value = '当前范围没有题目，请刷新题库后添加题目。';
      return;
    }
    await loadCurrent();
  } catch (cause) {
    if (active && !request.signal.aborted)
      practiceError.value = getErrorMessage(cause, '准备题目失败，请重试');
  } finally {
    if (practiceController === request) practiceLoading.value = false;
  }
}
async function loadCurrent() {
  practiceController?.abort();
  const request = new AbortController();
  practiceController = request;
  practiceLoading.value = true;
  current.value = null;
  revealed.value = false;
  practiceError.value = '';
  try {
    const result = await getQuestion(session.value[position.value], request.signal);
    if (active && !request.signal.aborted) {
      current.value = result;
      practiceViewport.value?.scrollTo({ top: 0, behavior: 'instant' });
    }
  } catch (cause) {
    if (active && !request.signal.aborted)
      practiceError.value = getErrorMessage(cause, '读取题目失败，可以重试或切换下一题');
  } finally {
    if (practiceController === request) practiceLoading.value = false;
  }
}
function retryPractice() {
  if (session.value.length) void loadCurrent();
  else void startPractice();
}
function move(direction: number) {
  position.value += direction;
  void loadCurrent();
}
function openEditor(item?: QuestionItem) {
  editing.value = item?.id || null;
  Object.assign(draft, {
    categoryId: item?.categoryId ?? defaultCategoryId.value,
    question: item?.question || '',
    answer: item?.answer || '',
  });
  snapshot = JSON.stringify(draft);
  editorVisible.value = true;
}
async function closeEditor(done?: () => void) {
  if (saving.value) return;
  if (dirty.value && !(await confirm('题目还有未保存的修改，确定放弃吗？', '放弃修改', '放弃修改')))
    return;
  editorVisible.value = false;
  done?.();
}
async function saveQuestion() {
  if (!canEdit.value) return;
  if (saving.value) return;
  if (!draft.categoryId) {
    ElMessage.warning('请先创建并选择所属分类');
    return;
  }
  if (!draft.question.trim()) {
    ElMessage.warning('请填写题目');
    return;
  }
  saving.value = true;
  try {
    if (editing.value) await updateQuestion(editing.value, { ...draft });
    else await createQuestion({ ...draft });
    editorVisible.value = false;
    ElMessage.success('题目已保存');
    await refresh();
  } catch (cause) {
    showErrorMessage(cause, '保存题目失败，请重试');
  } finally {
    saving.value = false;
  }
}
async function removeQuestion(item: QuestionItem) {
  if (!canEdit.value) return;
  if (
    busy.value ||
    !(await confirm('确定删除这道题目及其答案吗？删除后无法恢复。', '删除题目', '删除'))
  )
    return;
  busy.value = true;
  try {
    await deleteQuestion(item.id);
    ElMessage.success('题目已删除');
    await refresh();
  } catch (cause) {
    showErrorMessage(cause, '删除失败，请重试');
  } finally {
    busy.value = false;
  }
}
function beginRename(category: QuestionCategory) {
  renaming.value = category.id;
  categoryDraft.value = category.name;
}
function cancelRename() {
  renaming.value = null;
  categoryDraft.value = '';
}
async function closeCategories(done?: () => void) {
  if (categorySaving.value) return;
  if (
    categoryDraft.value.trim() &&
    !(await confirm('分类名称尚未保存，确定放弃吗？', '放弃修改', '放弃修改'))
  )
    return;
  cancelRename();
  categoryVisible.value = false;
  done?.();
}
async function saveCategory() {
  if (!canEdit.value) return;
  if (categorySaving.value) return;
  if (!categoryDraft.value.trim()) {
    ElMessage.warning('请填写分类名称');
    return;
  }
  categorySaving.value = true;
  try {
    if (renaming.value) await renameQuestionCategory(renaming.value, categoryDraft.value.trim());
    else {
      const category = await createQuestionCategory(categoryDraft.value.trim());
      draft.categoryId = category.id;
      importCategory.value = category.id;
    }
    cancelRename();
    ElMessage.success('分类已保存');
    await refresh();
  } catch (cause) {
    showErrorMessage(cause, '保存分类失败，请重试');
  } finally {
    categorySaving.value = false;
  }
}
async function removeCategory(category: QuestionCategory) {
  if (!canEdit.value) return;
  if (
    categorySaving.value ||
    !(await confirm(
      `确定删除“${category.name}”及分类内的全部题目吗？当前共${category.count}道题，删除后无法恢复。`,
      '删除分类及题目',
      '全部删除',
    ))
  )
    return;
  categorySaving.value = true;
  try {
    await deleteQuestionCategory(category.id);
    if (renaming.value === category.id) cancelRename();
    if (draft.categoryId === category.id) draft.categoryId = undefined;
    if (importCategory.value === category.id) importCategory.value = undefined;
    ElMessage.success('分类及题目已删除');
    await refresh();
  } catch (cause) {
    showErrorMessage(cause, '删除分类失败，请重试');
  } finally {
    categorySaving.value = false;
  }
}
function openImport() {
  importCategory.value = defaultCategoryId.value;
  importFile.value = null;
  if (fileInput.value) fileInput.value.value = '';
  importVisible.value = true;
}
function chooseFile(event: Event) {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0];
  importFile.value = null;
  if (!file) return;
  if (!/\.(xlsx|csv|json)$/i.test(file.name) || !file.size || file.size > 2 * 1024 * 1024) {
    ElMessage.warning('请选择不超过2MB的 .xlsx、.csv 或 .json 文件');
    input.value = '';
    return;
  }
  importFile.value = file;
}
async function closeImport(done?: () => void) {
  if (importing.value) return;
  if (
    importFile.value &&
    !(await confirm('所选题库尚未导入，确定取消吗？', '取消导入', '取消导入'))
  )
    return;
  importVisible.value = false;
  done?.();
}
async function upload() {
  if (!canEdit.value) return;
  if (importing.value || !importCategory.value || !importFile.value) return;
  importing.value = true;
  try {
    const result = await importQuestions(importFile.value, importCategory.value);
    importVisible.value = false;
    ElMessage.success(`导入${result.imported}题，跳过${result.skipped}道重复题目`);
    await refresh();
  } catch (cause) {
    showErrorMessage(cause, '导入失败，请检查题库格式后重试');
  } finally {
    importing.value = false;
  }
}
function downloadTemplate(format: 'csv' | 'json') {
  const content =
    format === 'csv'
      ? '\uFEFF"题目","答案"\r\n"什么是闭包？","函数与其词法环境的组合。"\r\n"请简述自己的学习计划。",""\r\n'
      : JSON.stringify(
          [
            { question: '什么是闭包？', answer: '函数与其词法环境的组合。' },
            { question: '请简述自己的学习计划。', answer: '' },
          ],
          null,
          2,
        );
  const url = URL.createObjectURL(
    new Blob([content], {
      type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
    }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `题库模板.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function canLeave() {
  if (saving.value || importing.value || categorySaving.value) {
    ElMessage.warning('正在保存，请稍候');
    return false;
  }
  if (dirty.value || categoryDraft.value.trim() || (importVisible.value && importFile.value))
    return confirm('还有未保存或未导入的内容，确定离开吗？', '放弃修改', '放弃修改');
  return true;
}
function goBack() {
  void router.push({
    path: '/home',
    query:
      typeof route.query.fromCategory === 'string' ? { category: route.query.fromCategory } : {},
  });
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (
    dirty.value ||
    categoryDraft.value.trim() ||
    importing.value ||
    (importVisible.value && importFile.value)
  ) {
    event.preventDefault();
    event.returnValue = '';
  }
}
onBeforeRouteLeave(canLeave);
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload);
  void refresh();
});
onBeforeUnmount(() => {
  active = false;
  refreshController?.abort();
  listController?.abort();
  practiceController?.abort();
  window.removeEventListener('beforeunload', beforeUnload);
});
</script>

<style scoped>
.question-header-actions {
  justify-content: flex-end;
}
.question-scope {
  display: flex;
  align-items: center;
  gap: var(--app-space-3);
  min-width: 0;
}
.question-scope label {
  white-space: nowrap;
  color: var(--theme-muted);
  font-size: var(--app-font-control-size);
}
.question-scope .el-select {
  width: 230px;
  min-width: 0;
}
.question-muted {
  margin: 0;
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  overflow-wrap: anywhere;
}
.question-status {
  padding: var(--app-space-5);
  color: var(--el-color-danger);
  overflow-wrap: anywhere;
}
.practice-area > .app-toolbar {
  padding: var(--app-space-4);
}
.practice-scroll {
  padding: var(--app-space-6);
}
.practice-question {
  max-width: 880px;
  margin: 0 auto;
}
.practice-prompt {
  margin: var(--app-space-5) 0 var(--app-space-6);
  color: var(--theme-text);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.practice-answer {
  margin-top: var(--app-space-5);
  padding: var(--app-space-5);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--app-radius-control);
  background: var(--app-surface-subtle);
}
.practice-answer h3 {
  margin: 0 0 var(--app-space-3);
  font-size: var(--app-font-body-size);
  font-weight: 600;
}
.question-full-text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.85;
}
.practice-end {
  margin-top: var(--app-space-5);
}
.question-list-toolbar {
  padding: var(--app-space-4);
}
.question-search {
  width: min(340px, 100%);
}
.question-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.question-list-item {
  display: flex;
  align-items: flex-start;
  gap: var(--app-space-4);
  padding: var(--app-space-5);
  border-top: 1px solid var(--el-border-color-lighter);
}
.question-item-body {
  flex: 1;
  min-width: 0;
}
.question-item-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--app-space-3);
  margin-bottom: var(--app-space-2);
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  overflow-wrap: anywhere;
}
.question-list-item h2 {
  margin: 0;
  font-size: var(--app-font-body-size);
  font-weight: 600;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}
.question-answer-preview {
  margin: var(--app-space-2) 0 0;
  color: var(--theme-muted);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.category-list {
  list-style: none;
  margin: var(--app-space-2) 0 0;
  padding: 0;
}
.category-list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--app-space-3);
  margin-top: var(--app-space-5);
}
.category-list-heading h3 {
  margin: 0;
  color: var(--theme-text);
  font-size: var(--app-font-body-size);
  font-weight: 600;
}
.category-list li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto var(--app-button-height) var(--app-button-height);
  align-items: center;
  gap: var(--app-space-2);
  padding: var(--app-space-2) 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.category-list li:last-child {
  border-bottom: 0;
}
.category-list li > .question-muted {
  white-space: nowrap;
}
.category-name {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.category-empty-help {
  margin-top: var(--app-space-4);
}
.question-file-control {
  gap: var(--app-space-3);
}
.question-file-control > .el-button {
  flex-shrink: 0;
}
.question-file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.question-import-notes {
  padding-top: var(--app-space-2);
}
@media (max-width: 900px) {
  .question-header {
    flex-wrap: wrap;
  }
  .question-header-actions {
    width: 100%;
  }
}
@media (max-width: 600px) {
  .practice-scroll {
    padding: var(--app-space-4);
  }
  .question-scope {
    flex: 1 1 100%;
  }
  .question-scope .el-select {
    flex: 1;
    width: auto;
  }
  .question-search {
    width: 100%;
  }
  .question-list-item {
    flex-wrap: wrap;
    gap: var(--app-space-2);
    padding: var(--app-space-4);
  }
  .question-list-item > .app-toolbar__actions {
    margin-left: auto;
  }
  .question-item-body {
    flex-basis: 100%;
  }
  .practice-prompt {
    font-size: 18px;
  }
}
</style>
