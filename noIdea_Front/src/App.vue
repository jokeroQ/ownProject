<script setup lang="ts">
import { onMounted, onUnmounted, shallowRef } from 'vue';
import { useRoute } from 'vue-router';
import { ElConfigProvider } from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import { loadTheme } from '@/utils/theme';
import WorkspacePages from '@/components/navigation/WorkspacePages.vue';
import { getCurrentUser, getToken } from '@/utils/auth';
import { useViewportHeight } from '@/utils/useViewportHeight';
import { setGlobalWatermark, removeGlobalWatermark } from '@/utils/useSetwatermarker';
import { saveWorkspaceTabs } from '@/utils/workspaceTabs';

const route = useRoute();
const currentUser = shallowRef(getCurrentUser());
useViewportHeight();
const syncWatermark = () => {
  const user = getCurrentUser();
  currentUser.value = user;
  if (user) setGlobalWatermark(user.username);
  else removeGlobalWatermark();
};
const syncTheme = () => {
  syncWatermark();
  if (!getToken()) saveWorkspaceTabs(null);
  void loadTheme();
};
const onStorage = (event: StorageEvent) => {
  if (event.key === 'user') syncWatermark();
  if (event.key === 'token' || event.key === null) {
    syncTheme();
    // A different tab switched accounts: also discard the old account's page data.
    window.location.assign('/');
  }
};
onMounted(() => {
  window.addEventListener('auth-changed', syncTheme);
  window.addEventListener('user-changed', syncWatermark);
  window.addEventListener('storage', onStorage);
  syncTheme();
});
onUnmounted(() => {
  window.removeEventListener('auth-changed', syncTheme);
  window.removeEventListener('user-changed', syncWatermark);
  window.removeEventListener('storage', onStorage);
  removeGlobalWatermark();
});
</script>

<template>
  <el-config-provider :locale="zhCn">
    <div class="theme-shell">
      <div class="theme-backdrop" aria-hidden="true"></div>
      <WorkspacePages
        v-if="route.meta.requiresAuth && currentUser"
        :key="currentUser.id"
        :user="currentUser"
      />
      <router-view v-else-if="!route.meta.requiresAuth" />
    </div>
  </el-config-provider>
</template>

<style scoped></style>
