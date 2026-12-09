<template>
  <div
    class="wheel-frame"
    :style="{ '--wheel-radius': `${radius}px`, '--wheel-hub-size': `${hubSize}px` }"
  >
    <div
      ref="chartElement"
      class="dinner-wheel"
      :class="{ 'dinner-wheel--spinning': duration > 0 }"
      :style="{ transform: `rotate(${turn}deg)`, transitionDuration: `${duration}ms` }"
      aria-hidden="true"
    ></div>
    <span v-if="radius" class="wheel-pointer" aria-hidden="true"></span>
    <button
      class="spin-button"
      data-dinner-spin
      :disabled="disabled || !radius"
      @click="$emit('spin')"
    >
      {{ duration > 0 ? '转动中' : '开转' }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { graphic, init, use, type ComposeOption, type EChartsType } from 'echarts/core';
import { PieChart, type PieSeriesOption } from 'echarts/charts';
import { TooltipComponent, type TooltipComponentOption } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { SVGRenderer } from 'echarts/renderers';

use([PieChart, TooltipComponent, LabelLayout, SVGRenderer]);

const props = defineProps<{
  entries: { label: string; color: string }[];
  angle: number;
  turn: number;
  duration: number;
  showNames: boolean;
  disabled: boolean;
}>();
defineEmits<{ spin: [] }>();

type WheelChartOption = ComposeOption<PieSeriesOption | TooltipComponentOption>;
const chartElement = ref<HTMLDivElement>();
const chartSize = shallowRef({ width: 0, height: 0 });
const radius = computed(() => {
  const { width, height } = chartSize.value;
  return Math.max(0, Math.min(242, width / 2 - 8, height / 2 - 12));
});
const hubSize = computed(() => Math.max(52, Math.min(radius.value * 0.44, 88)));
let chart: EChartsType | undefined;
let observer: ResizeObserver | undefined;

function draw() {
  const element = chartElement.value;
  const wheelRadius = radius.value;
  if (!chart || !element || !wheelRadius) return;
  const showLabels = props.showNames && props.duration === 0;
  const { width, height } = chartSize.value;
  const startAngle = 90 - props.angle;
  const sectorAngle = (2 * Math.PI) / Math.max(1, props.entries.length);
  const labelStyle = {
    fontFamily: getComputedStyle(element).fontFamily,
    fontSize: 12,
    fontWeight: 600,
    lineHeight: 16,
  };
  const labelRadii = props.entries.map(({ label }) => {
    if (!showLabels) return 0;
    const text = new graphic.Text({ style: { ...labelStyle, text: label } }).getBoundingRect();
    const halfHeight = text.height / 2 + 1;
    // Keep the whole label between the hub, both sector edges, and the wheel rim.
    const innerEdge = Math.max(hubSize.value / 2 + 6, halfHeight / Math.tan(sectorAngle / 2));
    const outerEdge = Math.sqrt(Math.max(0, (wheelRadius - 4) ** 2 - halfHeight ** 2));
    return text.width <= outerEdge - innerEdge ? (innerEdge + outerEdge) / 2 : 0;
  });
  chart.setOption<WheelChartOption>(
    {
      animation: false,
      tooltip: {
        show: props.duration === 0,
        trigger: 'item',
        formatter: '{b}',
        confine: true,
        className: 'dinner-wheel-tip',
        backgroundColor: 'var(--el-bg-color-overlay)',
        borderColor: 'var(--el-border-color-light)',
        textStyle: { color: 'var(--theme-text)', fontSize: 12 },
      },
      series: {
        type: 'pie',
        radius: wheelRadius,
        center: ['50%', '50%'],
        startAngle,
        clockwise: true,
        silent: props.duration > 0,
        emphasis: { disabled: true },
        itemStyle: { borderColor: 'var(--el-bg-color)', borderWidth: 1 },
        labelLayout: ({ dataIndex }) => {
          if (dataIndex == null) return {};
          const middle = (-startAngle * Math.PI) / 180 + (dataIndex + 0.5) * sectorAngle;
          return {
            x: width / 2 + Math.cos(middle) * labelRadii[dataIndex],
            y: height / 2 + Math.sin(middle) * labelRadii[dataIndex],
          };
        },
        label: {
          show: showLabels,
          position: 'inside',
          rotate: 'radial',
          color: '#20242a',
          ...labelStyle,
        },
        labelLine: { show: false },
        data: props.entries.map((entry, index) => ({
          name: entry.label,
          value: 1,
          itemStyle: { color: entry.color },
          label: { show: labelRadii[index] > 0 },
        })),
      },
    },
    { notMerge: true },
  );
}

watch(() => [props.entries, props.angle, props.duration, props.showNames], draw, { flush: 'post' });
onMounted(() => {
  const element = chartElement.value;
  if (!element) return;
  observer = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = element;
    if (!width || !height) return;
    chartSize.value = { width, height };
    if (chart) chart.resize({ width, height, silent: true });
    else chart = init(element, undefined, { renderer: 'svg', width, height });
    draw();
  });
  observer.observe(element);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  chart?.dispose();
});
</script>

<style scoped>
.wheel-frame {
  position: relative;
  flex-shrink: 0;
  width: min(100%, 760px);
  height: min(540px, max(0px, calc(100cqh - var(--wheel-chrome))));
}
.dinner-wheel {
  width: 100%;
  height: 100%;
  transition-property: transform;
  transition-timing-function: cubic-bezier(0.15, 0.7, 0.12, 1);
}
.dinner-wheel--spinning {
  will-change: transform;
}
.wheel-pointer {
  position: absolute;
  z-index: 2;
  left: 50%;
  top: calc(50% - var(--wheel-radius) - var(--app-space-2));
  width: 20px;
  height: 32px;
  transform: translateX(-50%);
  background: var(--el-color-primary);
  clip-path: polygon(0 0, 100% 0, 50% 100%);
  pointer-events: none;
}
.spin-button {
  position: absolute;
  top: 50%;
  left: 50%;
  width: var(--wheel-hub-size);
  aspect-ratio: 1;
  padding: 0;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  border: 4px solid var(--el-bg-color);
  background: var(--el-bg-color);
  box-shadow: 0 2px 16px #0002;
  color: var(--theme-text);
  cursor: pointer;
  font-size: clamp(14px, 4cqw, 20px);
  font-weight: 700;
  line-height: 1.2;
}
.spin-button:disabled {
  cursor: default;
}
.spin-button:focus-visible {
  outline: 2px solid var(--el-color-primary);
  outline-offset: var(--app-space-1);
}
</style>
