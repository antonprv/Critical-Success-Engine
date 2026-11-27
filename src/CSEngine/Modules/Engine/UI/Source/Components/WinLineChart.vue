<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, ref } from "vue";
import "../Styles/Fonts/JetBrainsMono/JetBrainsMono.css";
import { CSLineChartController, ProfilerSurfaceOf } from "../Controls/ProfilerControllers";
import { UseKit } from "../Core/KitContext";
import { UseControl } from "../Core/UseControl";
import { UsePanelChrome } from "./UsePanelChrome";
import { UseWidth } from "./UseWidth";

const props = defineProps<{ controller?: CSLineChartController; }>();
const c = UseControl(props.controller ?? new CSLineChartController());
defineExpose({ controller: c });

const root = ref<HTMLElement | null>(null);
const width = UseWidth(root);
const chrome = UsePanelChrome();
const height = computed(() => chrome.value.LineChartHeight);
const lines = computed(() => c.Series.map((series) => ({ ...series, points: c.Points(series, width.value, height.value) })));
const x = (time: number) => ((time - c.From) / (c.To - c.From)) * width.value;
const legendFont = computed(() => `${chrome.value.Label}px`);
const kit = UseKit();
const surface = computed(() => ProfilerSurfaceOf(kit.Dark));
</script>

<template>
	<div ref="root" class="line-chart cse-mono">
		<svg :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`" role="img" aria-label="Counters">
			<rect x="0" y="0" :width="width" :height="height" :fill="surface.Background" />
			<line v-for="(marker, index) in c.Markers" :key="index" :x1="x(marker.At)" :x2="x(marker.At)" y1="0" :y2="height" :stroke="marker.Color" stroke-dasharray="2 2"><title>{{ marker.Label }}</title></line>
			<polyline v-for="line in lines" :key="line.Name" :points="line.points" fill="none" :stroke="line.Color" stroke-width="1" />
			<text x="4" :y="chrome.Label + 1" :fill="surface.Text" :font-size="chrome.Label">{{ c.Max.toLocaleString("en-US") }}</text>
		</svg>
		<div class="line-chart__legend" :style="{ fontSize: legendFont }">
			<span v-for="line in lines" :key="line.Name" class="line-chart__item" :style="{ color: line.Color }">{{ line.Name }}</span>
		</div>
	</div>
</template>

<style>
.line-chart {
	width: 100%;
	height: 100%;
	overflow: hidden;
	background: v-bind("surface.Background");
	color: v-bind("surface.Text");
	font-size: v-bind("legendFont");
}

.line-chart__legend {
	display: flex;
	flex-wrap: wrap;
	gap: 4px 12px;
	padding: 2px 6px;
}
</style>
