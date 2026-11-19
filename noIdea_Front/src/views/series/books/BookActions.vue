<template>
  <div class="book-actions">
    <el-tooltip :content="entry?.readStatus ? '移出书架' : '加入书架'" :trigger-keys="[]">
      <span>
        <el-button
          v-edit-access="'series'"
          class="app-icon-button"
          :icon="entry?.readStatus ? StarFilled : Star"
          :aria-label="`${entry?.readStatus ? '移出书架' : '加入书架'} ${book.title}`"
          :aria-pressed="Boolean(entry?.readStatus)"
          :disabled="busy"
          @click="emit('toggle')"
        />
      </span>
    </el-tooltip>
    <el-select
      v-edit-access="'series'"
      class="book-status-select"
      :model-value="entry?.readStatus || undefined"
      :aria-label="`阅读状态 ${book.title}`"
      :disabled="busy"
      placeholder="阅读状态"
      @change="emit('status', $event)"
    >
      <el-option value="want" label="想读" />
      <el-option value="reading" label="在读" />
      <el-option value="read" label="已读" />
    </el-select>
  </div>
</template>
<script setup lang="ts">
import { Star, StarFilled } from '@element-plus/icons-vue';
import type { Book, BookState, ReadStatus } from '@/api/books';
defineProps<{ book: Book; entry?: BookState; busy: boolean }>();
const emit = defineEmits<{ toggle: []; status: [value: ReadStatus] }>();
</script>
<style scoped>
.book-actions {
  display: flex;
  align-items: center;
  gap: var(--app-space-2);
  min-width: 0;
}
.book-status-select {
  width: 108px;
}
</style>
