<template>
  <p v-if="readOnly" class="app-form-help" role="status" :title="compact ? notice : undefined">
    {{ compact ? '仅可查看' : notice }}
  </p>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { featureForPath, featurePermission } from '@/utils/featureAccess';
withDefaults(defineProps<{ compact?: boolean }>(), { compact: false });
const notice = '当前功能仅可查看，编辑权限由管理员设置。';
const route = useRoute();
const readOnly = computed(() => {
  const key = featureForPath(route.path);
  return key && !featurePermission(key).edit;
});
</script>
