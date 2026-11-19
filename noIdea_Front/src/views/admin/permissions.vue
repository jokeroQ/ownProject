<template>
  <div class="app-page app-page--contained" tabindex="0" aria-label="权限管理页面">
    <div class="app-page__content app-page__content--contained">
      <header class="app-page__header">
        <PageBackButton label="返回用户管理" @click="goBack" />
        <div class="app-page__heading">
          <h1 class="app-page__title">权限管理</h1>
          <p class="app-page__description">按用户设置各功能的查看与编辑权限。</p>
        </div>
        <el-button
          type="primary"
          :loading="saving"
          :disabled="!changed || loading || data?.user.role === 'admin'"
          @click="save"
          >保存权限</el-button
        >
      </header>
      <section class="app-panel app-scroll-panel" aria-label="用户功能权限">
        <div class="app-toolbar app-panel__toolbar">
          <div class="permission-user">
            <label for="permission-user">用户</label>
            <el-select
              id="permission-user"
              :model-value="selectedId"
              filterable
              remote
              :remote-method="searchUsers"
              :loading="searching"
              :disabled="saving"
              aria-label="选择权限用户"
              @change="chooseUser"
            >
              <el-option
                v-for="user in options"
                :key="user.id"
                :value="user.id"
                :label="`${user.username} · ID ${user.id}`"
              />
            </el-select>
          </div>
          <span v-if="data" class="app-form-help">{{
            data.user.role === 'admin' ? '管理员拥有全部功能权限' : data.user.email
          }}</span>
          <el-tooltip content="重新加载权限" :trigger-keys="[]"
            ><el-button
              class="app-icon-button"
              :icon="Refresh"
              aria-label="重新加载权限"
              :disabled="loading || saving || !selectedId"
              @click="reload"
          /></el-tooltip>
        </div>
        <div class="app-scroll-panel__body app-scroll-panel__body--table">
          <div class="app-table-viewport">
            <p v-if="saveError" class="app-table__notice" role="alert">{{ saveError }}</p>
            <p class="app-table__notice">
              关闭查看会同时关闭编辑；首页保留查看，方便返回。保存后，该用户所有设备需重新登录。
            </p>
            <div v-if="loading" class="app-loading-state" role="status">正在读取权限…</div>
            <div v-else-if="error" class="app-empty" role="alert">
              <p>{{ error }}</p>
              <el-button @click="load(selectedId)">重试</el-button>
            </div>
            <div v-else-if="!data" class="app-empty">
              <p class="app-empty__title">请选择用户</p>
            </div>
            <div v-else class="app-table-scroll" tabindex="0" aria-label="功能权限列表滚动区域">
              <table class="app-table permission-table" aria-label="功能查看和编辑权限">
                <colgroup>
                  <col />
                  <col class="permission-column" />
                  <col class="permission-column" />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">功能页面</th>
                    <th scope="col">
                      <el-checkbox
                        :model-value="all('view')"
                        :indeterminate="some('view') && !all('view')"
                        :disabled="saving || data.user.role === 'admin'"
                        aria-label="全部查看权限"
                        @change="setAll('view', $event)"
                        >查看</el-checkbox
                      >
                    </th>
                    <th scope="col">
                      <el-checkbox
                        :model-value="all('edit')"
                        :indeterminate="some('edit') && !all('edit')"
                        :disabled="saving || data.user.role === 'admin'"
                        aria-label="全部编辑权限"
                        @change="setAll('edit', $event)"
                        >编辑</el-checkbox
                      >
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="feature in data.features" :key="feature.key">
                    <td>
                      <strong>{{ feature.label }}</strong>
                    </td>
                    <td>
                      <el-checkbox
                        :model-value="draft[feature.key]?.view"
                        :disabled="saving || data.user.role === 'admin' || feature.alwaysView"
                        :aria-label="`${feature.label}查看权限`"
                        @change="setPermission(feature.key, 'view', $event)"
                      />
                    </td>
                    <td>
                      <el-checkbox
                        :model-value="draft[feature.key]?.edit"
                        :disabled="saving || data.user.role === 'admin'"
                        :aria-label="`${feature.label}编辑权限`"
                        @change="setPermission(feature.key, 'edit', $event)"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <footer class="app-table-pagination">
          <span role="status">{{ syncStatus }}</span
          ><span v-if="data" class="app-form-help"
            >{{ data.features.length }} 个功能 · 管理页面仅管理员可见</span
          >
        </footer>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh } from '@element-plus/icons-vue';
import PageBackButton from '@/components/navigation/PageBackButton.vue';
import {
  getManagedUsers,
  getManagedUserPermissions,
  saveManagedUserPermissions,
  type ManagedPermissions,
  type ManagedUser,
} from '@/api/adminUsers';
import type { FeaturePermissions } from '@/utils/featureAccess';
import { getErrorMessage } from '@/utils/errors';
defineOptions({ name: 'FeaturePermissionsPage' });
const route = useRoute(),
  router = useRouter();
const options = ref<ManagedUser[]>([]),
  selectedId = ref<number>(),
  data = ref<ManagedPermissions | null>(null),
  draft = ref<FeaturePermissions>({});
const loading = ref(false),
  searching = ref(false),
  saving = ref(false),
  error = ref(''),
  saveError = ref('');
const changed = computed(
  () => !!data.value && JSON.stringify(draft.value) !== JSON.stringify(data.value.permissions),
);
const syncStatus = computed(() =>
  loading.value
    ? '正在读取权限…'
    : error.value
      ? '权限尚未读取'
      : !data.value
        ? '请选择用户'
        : changed.value
          ? '有未保存的权限修改'
          : '权限设置已同步',
);
let controller: AbortController | undefined,
  searchController: AbortController | undefined,
  active = true;
async function searchUsers(keyword = '') {
  searchController?.abort();
  const request = new AbortController();
  searchController = request;
  searching.value = true;
  try {
    const result = await getManagedUsers({ keyword, page: 1, pageSize: 20 }, request.signal);
    if (!request.signal.aborted)
      options.value = [
        ...new Map(
          [...(data.value ? [data.value.user] : []), ...result.users].map((user) => [
            user.id,
            user,
          ]),
        ).values(),
      ];
  } catch (cause) {
    if (!request.signal.aborted) error.value = getErrorMessage(cause, '用户列表读取失败');
  } finally {
    if (searchController === request) searching.value = false;
  }
}
async function discard() {
  if (saving.value) return false;
  if (!changed.value) return true;
  try {
    await ElMessageBox.confirm('当前权限尚未保存，确定放弃这些修改吗？', '放弃权限修改', {
      confirmButtonText: '放弃修改',
      cancelButtonText: '继续编辑',
      type: 'warning',
    });
    return true;
  } catch {
    return false;
  }
}
async function load(id?: number) {
  if (!id) return;
  controller?.abort();
  const request = new AbortController();
  controller = request;
  loading.value = true;
  error.value = '';
  saveError.value = '';
  data.value = null;
  draft.value = {};
  selectedId.value = id;
  try {
    const result = await getManagedUserPermissions(id, request.signal);
    if (request.signal.aborted) return;
    data.value = result;
    draft.value = structuredClone(result.permissions);
    if (!options.value.some((user) => user.id === id)) options.value.unshift(result.user);
  } catch (cause) {
    if (!request.signal.aborted) error.value = getErrorMessage(cause, '权限读取失败');
  } finally {
    if (controller === request) loading.value = false;
  }
}
async function chooseUser(id: number) {
  if (id === selectedId.value || !(await discard())) return;
  await router.replace({ query: { ...route.query, user: String(id) } });
  if (active) await load(id);
}
async function reload() {
  if (await discard()) await load(selectedId.value);
}
function setPermission(key: string, action: 'view' | 'edit', value: unknown) {
  const access = draft.value[key];
  if (!access || saving.value || data.value?.user.role === 'admin') return;
  access[action] = Boolean(value);
  if (action === 'view' && !value) access.edit = false;
  if (action === 'edit' && value) access.view = true;
}
const all = (action: 'view' | 'edit') => Object.values(draft.value).every((value) => value[action]);
const some = (action: 'view' | 'edit') => Object.values(draft.value).some((value) => value[action]);
function setAll(action: 'view' | 'edit', value: unknown) {
  for (const feature of data.value?.features || []) {
    if (action === 'view' && feature.alwaysView) continue;
    setPermission(feature.key, action, value);
  }
}
async function save() {
  if (!changed.value || !selectedId.value || saving.value || !data.value) return;
  saving.value = true;
  saveError.value = '';
  try {
    const result = await saveManagedUserPermissions(selectedId.value, draft.value);
    if (!active) return;
    data.value = { ...data.value, ...result.data };
    draft.value = structuredClone(result.data.permissions);
    ElMessage.success(result.message);
  } catch (cause) {
    if (active) saveError.value = getErrorMessage(cause, '保存失败，修改已保留');
  } finally {
    saving.value = false;
  }
}
function goBack() {
  void router.push({
    path: '/admin/users',
    query:
      typeof route.query.fromCategory === 'string'
        ? { fromCategory: route.query.fromCategory }
        : {},
  });
}
onBeforeRouteLeave(discard);
onMounted(async () => {
  await searchUsers();
  if (!active) return;
  const id = Number(route.query.user);
  await load(Number.isSafeInteger(id) && id > 0 ? id : options.value[0]?.id);
});
onBeforeUnmount(() => {
  active = false;
  controller?.abort();
  searchController?.abort();
});
</script>
<style scoped>
.permission-user {
  display: flex;
  align-items: center;
  gap: var(--app-space-3);
  min-width: 0;
  flex: 1 1 260px;
  max-width: 440px;
}
.permission-user .el-select {
  flex: 1;
  min-width: 0;
}
.permission-column {
  width: 90px;
}
.permission-table {
  min-width: 0;
}
.permission-table strong {
  font-weight: 500;
}
</style>
