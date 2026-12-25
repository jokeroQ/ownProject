<template>
  <div class="signature-page app-page app-page--workspace">
    <div class="app-page__content app-page__content--workspace">
      <header class="signature-header app-page__header">
        <PageBackButton @click="goBack" />
        <div class="app-page__heading">
          <h1 class="app-page__title">我的签名板</h1>
          <FeatureAccessHint />
          <p class="app-page__description">用鼠标、手指或触控笔留下签名</p>
        </div>
      </header>
      <main class="signature-layout">
        <section ref="workspace" class="signature-workspace" aria-label="签名工作区">
          <div class="signature-sheet">
            <canvas
              ref="signatureCanvas"
              class="signature-canvas"
              :style="canvasStyle"
              data-signature-canvas
              aria-label="签名画布，可使用鼠标、手指或触控笔书写"
            ></canvas>
            <footer ref="signatureControls" class="signature-controls">
              <p class="signature-hint" role="status">
                {{ status || '在画布内书写，调整窗口或旋转屏幕会保留笔迹。' }}
              </p>
              <div class="signature-actions">
                <el-tooltip
                  content="撤销上一笔"
                  :trigger-keys="[]"
                  :popper-options="viewportPopperOptions"
                >
                  <span>
                    <el-button
                      v-edit-access="'signPad'"
                      class="app-icon-button"
                      :icon="RefreshLeft"
                      :disabled="!canChangeCanvas || !strokeCount"
                      aria-label="撤销上一笔"
                      @click="undoStroke"
                    />
                  </span>
                </el-tooltip>
                <el-tooltip
                  content="重做下一笔"
                  :trigger-keys="[]"
                  :popper-options="viewportPopperOptions"
                >
                  <span>
                    <el-button
                      v-edit-access="'signPad'"
                      class="app-icon-button"
                      :icon="RefreshRight"
                      :disabled="!canChangeCanvas || !undoneStrokes.length"
                      aria-label="重做下一笔"
                      @click="redoStroke"
                    />
                  </span>
                </el-tooltip>
                <el-tooltip
                  content="画笔设置"
                  :trigger-keys="[]"
                  :popper-options="viewportPopperOptions"
                >
                  <el-button
                    v-edit-access="'signPad'"
                    class="app-icon-button"
                    :icon="EditPen"
                    :disabled="!canChangeCanvas"
                    aria-label="画笔设置"
                    @click="brushSettingsVisible = true"
                  />
                </el-tooltip>
                <el-button
                  v-edit-access="'signPad'"
                  :disabled="!canChangeCanvas"
                  data-signature-clear
                  @click="goClear"
                >
                  清空
                </el-button>
                <el-button
                  v-edit-access="'signPad'"
                  type="primary"
                  :disabled="drawing"
                  :loading="saving"
                  data-signature-save
                  @click="goSave"
                >
                  保存签名
                </el-button>
              </div>
            </footer>
          </div>
        </section>
        <SignatureHistory :saved="savedSignature" />
      </main>
    </div>
    <el-dialog
      v-model="brushSettingsVisible"
      title="画笔设置"
      width="360"
      destroy-on-close
      append-to-body
    >
      <el-form
        class="app-form"
        label-width="calc(var(--app-form-label-width) + var(--app-form-column-gap))"
        :disabled="!canEdit"
        @submit.prevent
      >
        <el-form-item label="粗细">
          <ElInputNumber
            :model-value="brushWidth"
            :min="1"
            :max="12"
            :step="0.5"
            :precision="1"
            controls-position="right"
            aria-label="笔画粗细"
            @update:model-value="setBrushWidth"
          >
            <template #suffix>px</template>
          </ElInputNumber>
        </el-form-item>
        <el-form-item label="颜色">
          <ElColorPicker
            :model-value="brushColor"
            :clearable="false"
            color-format="hex"
            aria-label="笔画颜色"
            @update:model-value="setBrushColor"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button type="primary" @click="brushSettingsVisible = false">完成</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { EditPen, RefreshLeft, RefreshRight } from '@element-plus/icons-vue';
import { ElColorPicker, ElInputNumber } from 'element-plus';
import 'element-plus/es/components/color-picker/style/css';
import 'element-plus/es/components/input-number/style/css';
import SignaturePad, { type PointGroup } from 'signature_pad';
import { createSignature, type SignatureRecord } from '@/api/signatures';
import PageBackButton from '@/components/navigation/PageBackButton.vue';
import FeatureAccessHint from '@/components/permissions/FeatureAccessHint.vue';
import { showErrorMessage } from '@/utils/errors';
import { useFeatureAccess } from '@/utils/featureAccess';
import { viewportPopperOptions } from '@/utils/ui';
import SignatureHistory from './SignatureHistory.vue';

defineOptions({ name: 'SignaturePage' });

const router = useRouter();
const route = useRoute();
const { canEdit } = useFeatureAccess('signPad');
const workspace = ref<HTMLElement | null>(null);
const signatureControls = ref<HTMLElement | null>(null);
const signatureCanvas = ref<HTMLCanvasElement | null>(null);
const savedSignature = ref<SignatureRecord | null>(null);
const saving = ref(false);
const drawing = ref(false);
const strokeCount = ref(0);
const undoneStrokes = shallowRef<PointGroup[]>([]);
const brushSettingsVisible = ref(false);
const brushWidth = ref(2.5);
const brushColor = ref('#172033');
const canChangeCanvas = computed(() => canEdit.value && !saving.value && !drawing.value);
const status = ref('');
const canvasSize = ref({ width: 0, height: 0 });
const canvasStyle = computed(() => ({
  width: `${canvasSize.value.width}px`,
  height: `${canvasSize.value.height}px`,
}));
let signaturePad: SignaturePad | null = null;
let observer: ResizeObserver | null = null;
let resizeFrame = 0;
let pixelRatioQuery: MediaQueryList | null = null;
let disposed = false;

function scaleSignature(groups: PointGroup[], scale: number): PointGroup[] {
  return groups.map((group) => ({
    ...group,
    minWidth: group.minWidth * scale,
    maxWidth: group.maxWidth * scale,
    dotSize: group.dotSize * scale,
    points: group.points.map((point) => ({ ...point, x: point.x * scale, y: point.y * scale })),
  }));
}
function resizeCanvas() {
  resizeFrame = 0;
  const canvas = signatureCanvas.value;
  const area = workspace.value;
  if (!canvas || !area || disposed || drawing.value) return;
  // A consistent aspect ratio preserves the shape and size after repeated rotations.
  const gap = parseFloat(getComputedStyle(canvas.parentElement!).rowGap) || 0;
  const availableHeight = Math.max(
    0,
    area.clientHeight - (signatureControls.value?.offsetHeight || 0) - gap,
  );
  const width = Math.min(area.clientWidth, availableHeight * 1.5, 1100);
  const height = width / 1.5;
  if (width < 1 || height < 1) return;
  const ratio = Math.max(window.devicePixelRatio || 1, 1);
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (
    Math.abs(canvasSize.value.width - width) < 0.1 &&
    canvas.width === pixelWidth &&
    canvas.height === pixelHeight
  )
    return;
  const data = signaturePad?.toData() || [];
  const scale = canvasSize.value.width ? width / canvasSize.value.width : 1;
  signaturePad?.off();
  canvasSize.value = { width, height };
  // Backing pixels follow DPR, while SignaturePad points remain in CSS coordinates.
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.getContext('2d')?.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  signaturePad = new SignaturePad(canvas, {
    backgroundColor: '#ffffff',
    penColor: brushColor.value,
    minWidth: brushWidth.value * 0.4,
    maxWidth: brushWidth.value,
  });
  signaturePad.addEventListener('beginStroke', beginStroke);
  signaturePad.addEventListener('endStroke', endStroke);
  if (!canEdit.value) signaturePad.off();
  if (data.length) signaturePad.fromData(scaleSignature(data, scale));
  if (undoneStrokes.value.length) undoneStrokes.value = scaleSignature(undoneStrokes.value, scale);
}
function scheduleResize() {
  if (!resizeFrame && !disposed) resizeFrame = requestAnimationFrame(resizeCanvas);
}
function watchPixelRatio() {
  pixelRatioQuery?.removeEventListener('change', onPixelRatioChange);
  pixelRatioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  pixelRatioQuery.addEventListener('change', onPixelRatioChange);
}
function onPixelRatioChange() {
  watchPixelRatio();
  scheduleResize();
}
function goBack() {
  void router.push({
    name: 'home',
    query:
      typeof route.query.fromCategory === 'string' ? { category: route.query.fromCategory } : {},
  });
}
function syncStrokeState() {
  drawing.value = false;
  strokeCount.value = signaturePad?.toData().length ?? 0;
}
function beginStroke(event: Event) {
  if (!canChangeCanvas.value || brushSettingsVisible.value) {
    event.preventDefault();
    return;
  }
  drawing.value = true;
  undoneStrokes.value = [];
  status.value = '';
}
function endStroke() {
  syncStrokeState();
  scheduleResize();
}
function undoStroke() {
  if (!canChangeCanvas.value || !signaturePad) return;
  const strokes = signaturePad.toData();
  const lastStroke = strokes.at(-1);
  if (!lastStroke) return;
  undoneStrokes.value = [...undoneStrokes.value, lastStroke];
  signaturePad.fromData(strokes.slice(0, -1));
  syncStrokeState();
  status.value = '已撤销上一笔';
}
function redoStroke() {
  if (!canChangeCanvas.value || !signaturePad) return;
  const lastUndone = undoneStrokes.value.at(-1);
  if (!lastUndone) return;
  undoneStrokes.value = undoneStrokes.value.slice(0, -1);
  signaturePad.fromData([lastUndone], { clear: false });
  syncStrokeState();
  status.value = '已重做下一笔';
}
function setBrushWidth(value: number | null | undefined) {
  if (typeof value === 'number' && Number.isFinite(value))
    brushWidth.value = Math.min(12, Math.max(1, value));
}
function setBrushColor(value: string | null) {
  if (value) brushColor.value = value;
}
watch([brushWidth, brushColor], ([width, color]) => {
  if (!signaturePad) return;
  signaturePad.minWidth = width * 0.4;
  signaturePad.maxWidth = width;
  signaturePad.penColor = color;
});
function resetCanvas() {
  signaturePad?.clear();
  undoneStrokes.value = [];
  syncStrokeState();
}
function goClear() {
  if (!canChangeCanvas.value) return;
  resetCanvas();
  status.value = '画布已清空';
}

async function exportSignature(canvas: HTMLCanvasElement) {
  let output = canvas;
  const maxWidth = 2200;
  if (canvas.width > maxWidth) {
    output = document.createElement('canvas');
    output.width = maxWidth;
    output.height = Math.round((canvas.height * maxWidth) / canvas.width);
    const context = output.getContext('2d');
    if (!context) throw new Error('无法生成签名图片');
    context.drawImage(canvas, 0, 0, output.width, output.height);
  }
  const image = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'));
  if (!image) throw new Error('无法生成签名图片');
  return image;
}

async function goSave() {
  if (!canChangeCanvas.value) return;
  const canvas = signatureCanvas.value;
  if (!canvas || !signaturePad || signaturePad.isEmpty()) {
    status.value = '请先在画布内签名';
    return;
  }
  saving.value = true;
  status.value = '正在保存签名…';
  try {
    const image = await exportSignature(canvas);
    if (disposed || !canEdit.value) return;
    const saved = await createSignature(image);
    if (!disposed) {
      savedSignature.value = saved;
      resetCanvas();
      status.value = '签名已保存，画布已清空';
    }
  } catch (error) {
    if (!disposed) {
      status.value = '签名保存失败，请重试';
      showErrorMessage(error, status.value);
    }
  } finally {
    saving.value = false;
  }
}
watch(canEdit, (allowed) => {
  if (allowed) {
    if (observer) signaturePad?.on();
  } else {
    signaturePad?.off();
    brushSettingsVisible.value = false;
    syncStrokeState();
  }
});

function startCanvas() {
  if (observer) return;
  observer = new ResizeObserver(scheduleResize);
  if (workspace.value) observer.observe(workspace.value);
  if (signatureControls.value) observer.observe(signatureControls.value);
  window.addEventListener('resize', scheduleResize);
  watchPixelRatio();
  if (canEdit.value) signaturePad?.on();
  resizeCanvas();
}
function pauseCanvas() {
  observer?.disconnect();
  observer = null;
  cancelAnimationFrame(resizeFrame);
  resizeFrame = 0;
  window.removeEventListener('resize', scheduleResize);
  pixelRatioQuery?.removeEventListener('change', onPixelRatioChange);
  pixelRatioQuery = null;
  signaturePad?.off();
  brushSettingsVisible.value = false;
  syncStrokeState();
}

onMounted(startCanvas);
onActivated(startCanvas);
onDeactivated(pauseCanvas);
onBeforeUnmount(() => {
  disposed = true;
  pauseCanvas();
  signaturePad = null;
});
</script>

<style scoped>
.signature-layout {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr) clamp(220px, 25%, 320px);
  grid-template-rows: minmax(0, 1fr);
  gap: var(--app-space-4);
  min-width: 0;
  min-height: 0;
}
.signature-workspace {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
}
.signature-sheet {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex-shrink: 0;
  gap: 16px;
  width: 100%;
  min-width: 0;
}
.signature-canvas {
  display: block;
  flex-shrink: 0;
  max-width: none;
  max-height: none;
  border-radius: 12px;
  background: #fff;
  box-shadow:
    0 0 0 1px var(--el-border-color),
    0 5px 24px rgb(0 0 0 / 4%);
  cursor: crosshair;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.signature-controls {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex-shrink: 0;
  gap: 10px;
  width: min(100%, 720px);
  text-align: center;
}
.signature-hint {
  max-width: 100%;
  margin: 0;
  color: var(--theme-muted);
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.signature-actions {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  max-width: 100%;
}
.signature-actions .el-button {
  margin: 0;
}
@media (max-width: 680px) and (orientation: portrait) {
  .signature-layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows:
      min(
        68%,
        calc(
          (100vw - 2 * var(--app-page-gutter-x)) / 1.5 + var(--app-button-height) +
            var(--app-space-8)
        )
      )
      minmax(0, 1fr);
    gap: var(--app-space-3);
  }
}
@media (max-width: 600px), (max-height: 600px) {
  .signature-sheet {
    gap: 12px;
  }
  .signature-canvas {
    border-radius: 10px;
  }
  .signature-controls {
    gap: 8px;
  }
  .signature-hint {
    font-size: var(--app-font-caption-size);
  }
}
@media (max-height: 450px) {
  .signature-sheet {
    gap: 10px;
  }
  .signature-controls {
    gap: 6px;
  }
}
</style>
