<template>
  <div
    v-if="replaceOpen"
    v-edit-access="'memos'"
    class="memo-replace"
    role="group"
    aria-label="在当前正文中查找替换"
    @keydown.esc="closeReplace"
  >
    <el-input
      ref="findInput"
      v-model="query"
      :maxlength="memoContentLimit"
      :disabled="busy"
      placeholder="查找正文"
      aria-label="查找内容"
      @input="cursor = 0"
      @keydown.enter="onEnter($event, false)"
    />
    <div class="app-search memo-replace__navigation">
      <span class="memo-replace__count" role="status">
        {{ hits.length ? `${currentIndex + 1} / ${hits.length}` : query ? '未找到' : '0 / 0' }}
      </span>
      <el-tooltip
        v-for="step in directions"
        :key="step.label"
        :content="step.label"
        :trigger-keys="[]"
        :popper-options="viewportPopperOptions"
      >
        <el-button
          class="app-icon-button"
          :icon="step.icon"
          :aria-label="step.label"
          :disabled="busy || hits.length < 2"
          @click="move(step.offset)"
        />
      </el-tooltip>
    </div>
    <el-input
      v-model="replacement"
      :maxlength="memoContentLimit"
      :disabled="busy"
      placeholder="替换为"
      aria-label="替换为"
      @keydown.enter="onEnter($event, true)"
    />
    <div class="app-search memo-replace__actions">
      <el-button :disabled="!canReplace || singleTooLong" @click="replace(false)">替换</el-button>
      <el-button :disabled="!canReplace || allTooLong" @click="replace(true)">全部替换</el-button>
    </div>
    <el-tooltip content="关闭查找替换" :trigger-keys="[]" :popper-options="viewportPopperOptions">
      <el-button
        class="app-icon-button memo-replace__close"
        :icon="Close"
        aria-label="关闭查找替换"
        @click="closeReplace"
      />
    </el-tooltip>
    <p v-if="allTooLong" class="memo-replace__warning" role="alert">
      {{ singleTooLong ? '替换' : '全部替换' }}后正文将超过
      {{ memoContentLimit }} 字，请缩短替换内容。
    </p>
    <div v-if="lastChange" class="memo-replace__result" role="status">
      已替换 {{ lastChange.count }} 处
      <el-button link type="primary" :disabled="busy" @click="undoReplace">撤销替换</el-button>
    </div>
  </div>
  <div class="memo-content app-scroll-panel__body">
    <div v-if="pattern" ref="highlights" class="memo-writing memo-highlight" aria-hidden="true">
      <template v-for="(hit, index) in hits" :key="index"
        >{{ hit.before
        }}<mark :class="{ 'is-current': replaceOpen && currentIndex === index }">{{
          hit.text
        }}</mark></template
      >{{ content.slice(hits[hits.length - 1]?.end ?? 0) }}
    </div>
    <textarea
      ref="textEditor"
      v-model="content"
      class="app-textarea memo-writing memo-textarea"
      aria-label="备忘正文"
      :placeholder="canEdit ? '输入备忘正文' : '暂无正文'"
      :maxlength="memoContentLimit"
      :readonly="!canEdit || busy"
      @input="lastChange = undefined"
      @scroll="syncHighlights"
      @keydown.esc="closeReplace"
    ></textarea>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { ArrowDown, ArrowUp, Close } from '@element-plus/icons-vue';
import type { InputInstance } from 'element-plus';
import { viewportPopperOptions } from '@/utils/ui';
import { memoContentLimit, memoPattern } from './memoText';

const props = defineProps<{
  canEdit: boolean;
  busy: boolean;
  search: string;
  replaceOpen: boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const content = defineModel<string>({ required: true });
const textEditor = ref<HTMLTextAreaElement>();
const highlights = ref<HTMLElement>();
const findInput = ref<InputInstance>();
const query = ref('');
const replacement = ref('');
const cursor = ref(0);
const lastChange = ref<{ before: string; cursor: number; count: number }>();
const directions = [
  { label: '上一个匹配', icon: ArrowUp, offset: -1 },
  { label: '下一个匹配', icon: ArrowDown, offset: 1 },
];

const pattern = computed(() => memoPattern(props.replaceOpen ? query.value : props.search, true));
const hits = computed(() => {
  if (!pattern.value) return [];
  const text = content.value;
  let end = 0;
  return Array.from(text.matchAll(pattern.value), (match) => {
    const before = text.slice(end, match.index);
    end = match.index + match[0].length;
    return { before, text: match[0], start: match.index, end };
  });
});
const currentIndex = computed(() =>
  Math.max(
    0,
    hits.value.findIndex((hit) => hit.start >= cursor.value),
  ),
);
const canReplace = computed(
  () => props.canEdit && props.replaceOpen && !props.busy && !!hits.value.length,
);
const growth = computed(() => replacement.value.length - query.value.length);
const singleTooLong = computed(
  () => canReplace.value && content.value.length + growth.value > memoContentLimit,
);
const allTooLong = computed(
  () =>
    canReplace.value && content.value.length + growth.value * hits.value.length > memoContentLimit,
);

watch(
  () => props.replaceOpen,
  async (open) => {
    lastChange.value = undefined;
    const editor = textEditor.value;
    if (!open || !editor) return;
    const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
    const useSelection = selected && !/[\r\n]/.test(selected);
    query.value = useSelection ? selected : props.search;
    cursor.value = useSelection ? editor.selectionStart : 0;
    replacement.value = '';
    await nextTick();
    findInput.value?.select();
  },
);

function closeReplace(event: KeyboardEvent | MouseEvent) {
  if (!props.replaceOpen || ('isComposing' in event && event.isComposing)) return;
  emit('close');
}

function onEnter(event: Event, inReplacement: boolean) {
  if (!(event instanceof KeyboardEvent) || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (inReplacement) replace(false);
  else move(event.shiftKey ? -1 : 1);
}

function move(offset: number) {
  const count = hits.value.length;
  if (!count || props.busy) return;
  cursor.value = hits.value[(currentIndex.value + offset + count) % count].start;
}

function replace(all: boolean) {
  if (!canReplace.value || !pattern.value || (all ? allTooLong.value : singleTooLong.value)) return;
  const hit = hits.value[currentIndex.value];
  const text = content.value;
  // Use a callback so that $&, $1 and similar input stay literal.
  const updated = all
    ? text.replace(pattern.value, () => replacement.value)
    : text.slice(0, hit.start) + replacement.value + text.slice(hit.end);
  if (updated !== text) {
    const count = all ? hits.value.filter((item) => item.text !== replacement.value).length : 1;
    lastChange.value = { before: text, cursor: cursor.value, count };
    content.value = updated;
  }
  cursor.value = all ? 0 : hit.start + replacement.value.length;
}

function undoReplace() {
  if (!lastChange.value || !props.canEdit || props.busy) return;
  content.value = lastChange.value.before;
  cursor.value = lastChange.value.cursor;
  lastChange.value = undefined;
}

function syncHighlights() {
  if (highlights.value && textEditor.value) highlights.value.scrollTop = textEditor.value.scrollTop;
}

function scrollToMatch() {
  const pane = highlights.value;
  const editor = textEditor.value;
  if (!pane || !editor) return;
  const active = pane.querySelector<HTMLElement>(props.replaceOpen ? 'mark.is-current' : 'mark');
  if (active) {
    const top = active.offsetTop;
    if (
      top < editor.scrollTop ||
      top + active.offsetHeight > editor.scrollTop + editor.clientHeight
    ) {
      editor.scrollTop = top - Math.max(0, (editor.clientHeight - active.offsetHeight) / 2);
    }
  } else if (!props.replaceOpen) editor.scrollTop = 0;
  syncHighlights();
  // A short viewport may also scroll outside the editor.
  if (props.replaceOpen && active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

watch(
  highlights,
  (pane, _, onCleanup) => {
    const editor = textEditor.value;
    if (!pane || !editor) return;
    const resize = new ResizeObserver(() => {
      if (document.activeElement !== editor) scrollToMatch();
    });
    resize.observe(editor);
    onCleanup(() => resize.disconnect());
  },
  { flush: 'post' },
);

watch(
  [pattern, cursor, content],
  ([nextPattern], [previousPattern]) => {
    if (nextPattern !== previousPattern || document.activeElement !== textEditor.value)
      scrollToMatch();
    else syncHighlights();
  },
  { flush: 'post' },
);
</script>

<style scoped>
.memo-replace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--app-space-2);
  margin: var(--app-space-3) var(--app-space-3) 0;
}
.memo-replace__navigation {
  justify-content: flex-end;
  gap: var(--app-space-1);
}
.memo-replace__actions > .el-button {
  margin: 0;
}
.memo-replace__count,
.memo-replace__result,
.memo-replace__warning {
  color: var(--theme-muted);
  font-size: var(--app-font-caption-size);
  font-variant-numeric: tabular-nums;
}
.memo-replace__result {
  display: flex;
  grid-column: 1 / -1;
  align-items: center;
  gap: var(--app-space-2);
}
.memo-replace__warning {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--el-color-danger);
}
.memo-content {
  position: relative;
  margin: var(--app-space-3);
  overflow: visible;
  border-radius: var(--app-radius-control);
  background: var(--app-control-bg);
}
.memo-writing {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  margin: 0;
  padding: var(--app-space-2) var(--app-space-3);
  font: inherit;
  font-size: var(--app-form-font-size);
  line-height: 1.65;
  overflow-wrap: break-word;
  white-space: pre-wrap;
  tab-size: 4;
}
.memo-textarea {
  width: 100%;
  height: 100%;
  resize: none;
  background: transparent;
}
.memo-highlight {
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: inherit;
  color: transparent;
  pointer-events: none;
}
.memo-highlight::after {
  content: '\200b';
}
.memo-highlight mark {
  border-radius: var(--app-space-1);
  color: transparent;
  background: color-mix(in srgb, var(--el-color-warning) 30%, var(--theme-surface));
}
.memo-highlight mark.is-current {
  background: color-mix(in srgb, var(--el-color-primary) 30%, var(--theme-surface));
  outline: 1px solid var(--ui-accent-text);
}
@media (max-width: 940px) {
  .memo-replace {
    grid-template-columns: minmax(0, 1fr) auto auto;
  }
  .memo-replace__close {
    grid-area: 1 / 3;
  }
  .memo-replace__actions {
    grid-column: 2 / -1;
  }
}
</style>
