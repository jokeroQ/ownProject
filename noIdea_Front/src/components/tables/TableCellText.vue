<template>
  <div class="app-table-text">
    <el-tooltip
      ref="tooltip"
      :disabled="!overflowing"
      :trigger="['hover', 'focus']"
      :trigger-keys="[]"
      :show-after="200"
      :popper-options="viewportPopperOptions"
      popper-class="app-table-text-popper"
      placement="top-start"
      effect="light"
    >
      <template #content>
        <div class="app-table-text__tooltip">{{ text }}</div>
      </template>
      <span
        ref="line"
        class="app-table-text__line"
        :tabindex="overflowing ? 0 : undefined"
        @keydown.esc="tooltip?.hide()"
      >
        {{ text }}
      </span>
    </el-tooltip>
  </div>
</template>

<script setup lang="ts">
import type { TooltipInstance } from 'element-plus';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { viewportPopperOptions } from '@/utils/ui';

const props = defineProps<{ text: string }>();
const line = ref<HTMLElement | null>(null);
const tooltip = ref<TooltipInstance | null>(null);
const overflowing = ref(false);
let observer: ResizeObserver | undefined;

function measureOverflow() {
  const element = line.value;
  overflowing.value = !!element && element.scrollWidth > element.clientWidth;
}

onMounted(() => {
  if (!line.value) return;
  measureOverflow();
  observer = new ResizeObserver(measureOverflow);
  observer.observe(line.value);
});
watch(() => props.text, measureOverflow, { flush: 'post' });
onBeforeUnmount(() => observer?.disconnect());
</script>
