<template>
  <div class="dinner-page app-page app-page--workspace">
    <div class="app-page__content app-page__content--workspace">
      <header class="dinner-header app-page__header">
        <PageBackButton @click="goBack" />
        <div class="app-page__heading">
          <h1 class="app-page__title">今晚吃什么</h1>
          <FeatureAccessHint />
        </div>
      </header>
      <el-alert v-if="error" :title="error" type="error" :closable="false"
        ><el-button text @click="load">重新加载</el-button></el-alert
      >
      <div v-if="settings" class="dinner-toolbar app-toolbar" aria-label="晚餐方案">
        <div class="dinner-selectors">
          <div class="dinner-selector">
            <label for="dinner-plan">当前方案</label>
            <el-select
              id="dinner-plan"
              :model-value="selectedPlanId"
              :disabled="controlsDisabled"
              aria-label="当前方案"
              @change="switchPlan"
            >
              <el-option
                v-for="plan in settings.plans"
                :key="plan.id"
                :label="plan.name"
                :value="plan.id"
              />
            </el-select>
          </div>
          <div v-if="categories.some(Boolean)" class="dinner-selector">
            <label for="dinner-category">参与类型</label>
            <el-select
              id="dinner-category"
              :model-value="selectedCategories"
              multiple
              filterable
              clearable
              placeholder="全部类型"
              :popper-options="viewportPopperOptions"
              :disabled="controlsDisabled"
              aria-label="参与类型"
              @change="selectCategories"
            >
              <template #tag>
                <span v-if="selectedCategories.length" class="dinner-selected-types">
                  {{
                    selectedCategories.length === 1
                      ? selectedCategories[0] || '未标类型'
                      : `已选 ${selectedCategories.length} 类`
                  }}
                </span>
              </template>
              <el-option
                v-for="category in categories"
                :key="category"
                :label="category || '未标类型'"
                :value="category"
              />
            </el-select>
          </div>
        </div>
        <div v-if="canEdit" class="dinner-plan-actions app-toolbar__actions">
          <el-tooltip content="新建方案" :trigger-keys="[]">
            <el-button
              v-edit-access="'dinner'"
              class="app-icon-button"
              :icon="Plus"
              :disabled="controlsDisabled"
              aria-label="新建方案"
              @click="openEditor()"
            />
          </el-tooltip>
          <el-tooltip content="编辑方案与选项" :trigger-keys="[]">
            <el-button
              v-edit-access="'dinner'"
              class="app-icon-button"
              :icon="Edit"
              :disabled="controlsDisabled"
              aria-label="编辑选项"
              @click="openEditor(activePlan)"
            />
          </el-tooltip>
          <el-tooltip v-if="settings.plans.length > 1" content="删除当前方案" :trigger-keys="[]">
            <el-button
              v-edit-access="'dinner'"
              class="app-icon-button"
              :icon="Delete"
              :disabled="controlsDisabled"
              aria-label="删除当前方案"
              @click="removePlan"
            />
          </el-tooltip>
        </div>
      </div>
      <main class="dinner-layout" v-loading="loading">
        <section v-if="options.length" class="wheel-stage" aria-label="晚餐转盘">
          <DinnerWheel
            :entries="wheelEntries"
            :angle="wheelAngle"
            :turn="spinTurn"
            :duration="duration"
            :show-names="showWheelNames"
            :disabled="controlsDisabled || options.length < 2"
            @spin="spin"
          />
          <el-switch
            v-model="showWheelNames"
            class="wheel-names-switch"
            aria-label="显示选项名称"
            active-text="显示名称"
            :disabled="spinning"
          />
        </section>
        <aside v-if="activePlan" class="dinner-details">
          <div class="dinner-result" role="status" aria-live="polite">
            <span v-if="result">今晚就吃</span>
            <h2 v-if="result">{{ result }}</h2>
            <span v-else-if="options.length < 2">至少 2 项才能转动，请切换类型。</span>
            <span v-else>{{ spinning ? '正在转动…' : '点击转盘开始' }}</span>
          </div>
          <div class="options-heading">
            <h2>候选菜单</h2>
            <span>{{ options.length }} 项</span>
          </div>
          <ul class="dinner-options" aria-label="候选菜单" tabindex="0">
            <li
              v-for="option in wheelEntries"
              :key="option.label"
              :class="{ chosen: result === option.label && !spinning }"
            >
              <i :style="{ background: option.color }" aria-hidden="true"></i>
              <span>{{ option.label }}</span>
              <span v-if="option.category" class="dinner-option-category">{{
                option.category
              }}</span>
            </li>
          </ul>
        </aside>
      </main>
      <el-dialog
        v-model="editing"
        :title="editingPlanId ? '编辑晚餐方案' : '新建晚餐方案'"
        width="520"
        destroy-on-close
        :close-on-click-modal="!saving"
        :show-close="!saving"
        :close-on-press-escape="!saving"
      >
        <div class="app-form">
          <div class="dinner-editor-plan app-form-row app-form-row--action">
            <label for="dinner-plan-name">方案名称</label>
            <el-input
              id="dinner-plan-name"
              v-model="draft.name"
              maxlength="24"
              :disabled="saving"
              aria-label="方案名称"
              placeholder="如工作日晚餐"
            />
            <el-tooltip content="添加选项" :trigger-keys="[]">
              <el-button
                class="app-icon-button"
                :icon="Plus"
                aria-label="添加选项"
                :disabled="optionLimitReached || saving"
                @click="addOption"
              />
            </el-tooltip>
            <p class="app-form-help" role="status">
              {{
                optionLimitReached
                  ? `已达 ${maxOptions} 项，删除后可添加。`
                  : `每套方案 2–${maxOptions} 项。输入新类型后选中即可添加。`
              }}
            </p>
          </div>
          <div
            v-for="(option, index) in draft.options"
            :key="option.id"
            class="option-row app-form-row app-form-row--action"
          >
            <label :for="`dinner-option-${option.id}`">选项 {{ index + 1 }}</label>
            <div class="dinner-option-fields">
              <el-input
                :id="`dinner-option-${option.id}`"
                v-model="option.label"
                maxlength="12"
                :disabled="saving"
                :aria-label="`选项 ${index + 1}`"
                placeholder="选项名称"
              />
              <el-select-v2
                :model-value="option.category"
                :options="editorCategories"
                filterable
                allow-create
                default-first-option
                :popper-options="viewportPopperOptions"
                :disabled="saving"
                :aria-label="`选项 ${index + 1} 的类型`"
                placeholder="可新建"
                @change="setOptionCategory(option, $event)"
              >
                <template #prefix>类型</template>
              </el-select-v2>
            </div>
            <el-tooltip :content="`删除选项 ${index + 1}`" :trigger-keys="[]">
              <el-button
                class="app-icon-button"
                :icon="Delete"
                :aria-label="`删除选项 ${index + 1}`"
                :disabled="draft.options.length <= 2 || saving"
                @click="draft.options.splice(index, 1)"
              />
            </el-tooltip>
          </div>
          <div class="app-form-row">
            <span></span>
            <div class="app-form-control app-form-control--flush">
              <el-button text :disabled="saving" @click="restoreOptions">恢复默认选项</el-button>
            </div>
          </div>
        </div>
        <template #footer>
          <el-button :disabled="saving" @click="editing = false">取消</el-button>
          <el-button v-edit-access="'dinner'" type="primary" :loading="saving" @click="save">
            保存方案
          </el-button>
        </template>
      </el-dialog>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Edit, Delete, Plus } from '@element-plus/icons-vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import PageBackButton from '@/components/navigation/PageBackButton.vue';
import FeatureAccessHint from '@/components/permissions/FeatureAccessHint.vue';
import {
  chooseDinnerPlan,
  deleteDinnerPlan,
  getDinnerSettings,
  saveDinnerPlan,
  type DinnerOption,
  type DinnerPlan,
  type DinnerPlanInput,
  type DinnerSettings,
} from '@/api/dinner';
import { getErrorMessage, showErrorMessage } from '@/utils/errors';
import { useFeatureAccess } from '@/utils/featureAccess';
import { viewportPopperOptions } from '@/utils/ui';
import DinnerWheel from './DinnerWheel.vue';

defineOptions({ name: 'DinnerWheelPage' });
const { canEdit } = useFeatureAccess('dinner');
const router = useRouter(),
  route = useRoute();
const maxOptions = 99;
const defaults = ['火锅', '牛肉面', '饺子', '炒饭', '麻辣烫', '烤肉', '轻食沙拉', '家常菜'];
const colors = [
  '#eabf92',
  '#a6c6ae',
  '#b4c9df',
  '#d1b8d8',
  '#e4b3ad',
  '#dfcc93',
  '#9dcac7',
  '#bcc2e3',
];
const settings = ref<DinnerSettings | null>(null);
const selectedPlanId = ref('');
const selectedCategories = ref<string[]>([]);
const activePlan = computed(() =>
  settings.value?.plans.find((plan) => plan.id === selectedPlanId.value),
);
const categories = computed(() => [
  ...new Set(activePlan.value?.options.map((option) => option.category)),
]);
const options = computed(() => {
  const entries = activePlan.value?.options ?? [];
  return selectedCategories.value.length
    ? entries.filter((option) => selectedCategories.value.includes(option.category))
    : entries;
});
const wheelEntries = computed(() =>
  options.value.map((option, index) => ({ ...option, color: colors[index % colors.length] })),
);
const showWheelNames = ref(true);
const editingPlanId = ref<string | null>(null);
type DraftOption = DinnerOption & { id: number };
type DinnerDraft = Omit<DinnerPlanInput, 'options'> & { options: DraftOption[] };
const draft = ref<DinnerDraft>({ name: '', options: [] });
let nextDraftOptionId = 0;
const editorCategories = computed(() => {
  const saved =
    settings.value?.plans.flatMap((plan) => plan.options.map((option) => option.category)) ?? [];
  const current = draft.value.options.map((option) => option.category);
  const names = [...new Set([...current, ...saved].filter(Boolean))];
  return [{ label: '不指定类型', value: '' }, ...names.map((value) => ({ label: value, value }))];
});
const optionLimitReached = computed(() => draft.value.options.length >= maxOptions);
const result = ref('');
const loading = ref(true),
  saving = ref(false),
  editing = ref(false),
  error = ref('');
const wheelAngle = ref(0);
const spinTurn = ref(0);
const duration = ref(0);
const spinning = computed(() => duration.value > 0);
const controlsDisabled = computed(
  () => loading.value || saving.value || spinning.value || !!error.value,
);
let timer = 0;
async function load() {
  loading.value = true;
  error.value = '';
  try {
    applySettings(await getDinnerSettings());
  } catch (e) {
    error.value = getErrorMessage(e, '晚餐方案加载失败，请重试');
  } finally {
    loading.value = false;
  }
}
function resetWheel() {
  result.value = '';
  duration.value = 0;
  spinTurn.value = 0;
  wheelAngle.value = 0;
}
function showPlan(id: string) {
  selectedPlanId.value = id;
  selectedCategories.value = [];
  resetWheel();
}
function applySettings(next: DinnerSettings) {
  settings.value = next;
  showPlan(next.activePlanId);
}
async function persist(change: () => Promise<DinnerSettings>, failureMessage: string) {
  saving.value = true;
  try {
    applySettings(await change());
    return true;
  } catch (e) {
    showErrorMessage(e, failureMessage);
    return false;
  } finally {
    saving.value = false;
  }
}
async function switchPlan(id: string) {
  if (controlsDisabled.value || id === selectedPlanId.value) return;
  if (!canEdit.value) {
    showPlan(id);
    return;
  }
  await persist(() => chooseDinnerPlan(id), '切换方案失败，请重试');
}
function selectCategories(categories: string[]) {
  if (controlsDisabled.value) return;
  selectedCategories.value = categories;
  resetWheel();
}
function createDraftOption(option: DinnerOption = { label: '', category: '' }): DraftOption {
  return { ...option, id: ++nextDraftOptionId };
}
function openEditor(plan?: DinnerPlan) {
  if (!canEdit.value || controlsDisabled.value) return;
  editingPlanId.value = plan?.id ?? null;
  draft.value = {
    name: plan?.name ?? '',
    options: plan?.options.map(createDraftOption) ?? [createDraftOption(), createDraftOption()],
  };
  editing.value = true;
}
async function addOption() {
  if (saving.value || optionLimitReached.value) return;
  const option = createDraftOption();
  draft.value.options.unshift(option);
  await nextTick();
  const input = document.getElementById(`dinner-option-${option.id}`);
  input?.closest('.el-dialog__body')?.scrollTo({ top: 0 });
  input?.focus();
}
function restoreOptions() {
  draft.value.options = defaults.map((label) => createDraftOption({ label, category: '' }));
}
function setOptionCategory(option: DinnerOption, value: string) {
  const name = value.trim();
  if ((value && !name) || Array.from(name).length > 12) {
    ElMessage.warning('类型名称需要 1–12 个字');
    return;
  }
  option.category = name;
}
async function save() {
  if (!canEdit.value || saving.value) return;
  const name = draft.value.name.trim();
  const options = draft.value.options.map(({ label, category }) => ({
    label: label.trim(),
    category: category.trim(),
  }));
  const labels = options.map((option) => option.label);
  if (!name || Array.from(name).length > 24) {
    ElMessage.warning('请输入 1–24 个字的方案名称');
    return;
  }
  if (
    labels.length < 2 ||
    labels.length > maxOptions ||
    labels.some((label) => !label || Array.from(label).length > 12) ||
    new Set(labels).size !== labels.length
  ) {
    ElMessage.warning(`请设置 2–${maxOptions} 个不同选项，每项 1–12 个字`);
    return;
  }
  if (
    await persist(
      () => saveDinnerPlan({ name, options }, editingPlanId.value),
      '保存方案失败，请重试',
    )
  ) {
    editing.value = false;
    ElMessage.success('晚餐方案已保存');
  }
}
async function removePlan() {
  const plan = activePlan.value;
  if (!plan || !canEdit.value || controlsDisabled.value || (settings.value?.plans.length ?? 0) < 2)
    return;
  try {
    await ElMessageBox.confirm(`确定删除晚餐方案「${plan.name}」及其选项吗？`, '删除晚餐方案', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      confirmButtonClass: 'el-button--danger',
    });
  } catch {
    return;
  }
  if (await persist(() => deleteDinnerPlan(plan.id), '删除方案失败，请重试')) {
    ElMessage.success('晚餐方案已删除');
  }
}
function spin() {
  const entries = options.value;
  if (controlsDisabled.value || entries.length < 2) return;
  const random = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / entries.length) * entries.length;
  do {
    crypto.getRandomValues(random);
  } while (random[0] >= limit);
  const index = random[0] % entries.length;
  const targetAngle = 360 - ((index + 0.5) * 360) / entries.length;
  result.value = '';
  duration.value = matchMedia('(prefers-reduced-motion: reduce)').matches ? 80 : 4500;
  spinTurn.value = 360 * 6 + ((targetAngle - wheelAngle.value + 360) % 360);
  timer = window.setTimeout(() => {
    wheelAngle.value = targetAngle;
    spinTurn.value = 0;
    duration.value = 0;
    result.value = entries[index].label;
  }, duration.value + 80);
}
function goBack() {
  void router.push({
    name: 'home',
    query:
      typeof route.query.fromCategory === 'string' ? { category: route.query.fromCategory } : {},
  });
}
onMounted(load);
onBeforeUnmount(() => clearTimeout(timer));
</script>
<style scoped>
h1,
h2,
p {
  margin: 0;
}
.dinner-page .el-alert {
  flex-shrink: 0;
}
.dinner-toolbar {
  display: grid;
  grid-template-columns: minmax(0, 616px) auto;
  justify-content: start;
  align-items: start;
  flex-shrink: 0;
  gap: var(--app-space-2);
}
.dinner-selectors {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--app-space-2) var(--app-space-4);
  min-width: 0;
}
.dinner-selector {
  display: flex;
  flex: 1 1 200px;
  align-items: center;
  gap: var(--app-space-2);
  min-width: 0;
  max-width: 300px;
}
.dinner-selector label {
  flex-shrink: 0;
  color: var(--theme-muted);
  font-size: var(--app-font-control-size);
}
.dinner-selector .el-select {
  flex: 1;
  min-width: 0;
}
.dinner-selected-types {
  max-width: 100%;
  overflow: hidden;
  color: var(--theme-text);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dinner-plan-actions {
  flex-wrap: nowrap;
  gap: var(--app-space-1);
}
.dinner-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(240px, 1fr);
  grid-template-rows: minmax(0, 1fr);
  flex: 1;
  min-width: 0;
  min-height: 0;
  gap: var(--app-space-6);
}
.wheel-stage {
  --wheel-chrome: calc(var(--app-button-height) + var(--app-space-2));
  container-type: size;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  gap: var(--app-space-2);
  padding: var(--app-space-2);
}
.wheel-names-switch {
  flex-shrink: 0;
}
.dinner-details {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-self: center;
  width: 100%;
  max-height: 100%;
  min-width: 0;
  min-height: 0;
  gap: var(--app-space-3);
}
.dinner-result {
  flex-shrink: 0;
}
.dinner-result > span {
  font-size: var(--app-font-caption-size);
  color: var(--theme-muted);
}
.dinner-result h2 {
  margin-top: var(--app-space-1);
  font-size: var(--app-page-title-size);
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.options-heading {
  display: flex;
  flex-shrink: 0;
  justify-content: space-between;
  align-items: center;
  gap: var(--app-space-2);
}
.options-heading h2 {
  font-size: var(--app-font-body-size);
}
.options-heading span {
  font-size: var(--app-font-caption-size);
  color: var(--theme-muted);
}
.dinner-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: minmax(30px, max-content);
  align-content: start;
  flex: 0 1 auto;
  min-height: 0;
  margin: 0;
  padding: 0 var(--app-space-1);
  gap: var(--app-space-1) var(--app-space-3);
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
}
.dinner-options:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: 2px;
  border-radius: var(--app-radius-control);
}
.dinner-options li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--app-space-1);
  min-width: 0;
  padding: var(--app-space-1) 0;
  font-size: var(--app-font-control-size);
  overflow-wrap: anywhere;
}
.dinner-options i {
  flex-shrink: 0;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.dinner-options .chosen {
  color: var(--ui-accent-text);
  font-weight: 600;
}
.dinner-option-category {
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  font-weight: 400;
}
.dinner-option-fields {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  gap: var(--app-space-2);
  min-width: 0;
}
.dinner-editor-plan {
  position: sticky;
  z-index: 1;
  inset-block-start: 0;
  row-gap: var(--app-space-2);
  background: var(--el-bg-color-overlay);
}
.dinner-editor-plan > .app-form-help {
  grid-column: 2 / -1;
}
@media (max-width: 460px) {
  .dinner-option-fields {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 760px) {
  .dinner-layout {
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    gap: var(--app-space-4);
  }
}
@media (max-width: 760px) and (orientation: portrait) {
  .dinner-layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1.2fr) minmax(0, 1fr);
    gap: var(--app-space-2);
  }
  .dinner-details {
    align-self: stretch;
  }
  .dinner-options {
    flex: 1;
  }
}
@media (max-height: 500px) {
  .dinner-details {
    gap: var(--app-space-2);
  }
}
</style>
