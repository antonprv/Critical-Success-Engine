<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed } from "vue";
import "../Styles/Fonts/JetBrainsMono/JetBrainsMono.css";
import { CSStatOverlayController } from "../Controls/StatOverlayController";
import { UseControl } from "../Core/UseControl";

const props = defineProps<{ controller?: CSStatOverlayController; }>();
const c = UseControl(props.controller ?? new CSStatOverlayController());
defineExpose({ controller: c });

/** stat unitgraph: 2 px a sample, as Unreal; the target time at 85 % of the height, or lower when frames take longer. */
const Width = 240, Height = 120;

const graph = computed(() => {
	const lines = c.Graph;
	if (!lines) return null;
	const longest = Math.max(c.TargetMs / 0.85, ...lines.flatMap((line) => line.Values).map((value) => value * 1.1));
	const msHeight = Height / longest;
	return {
		target: Height - c.TargetMs * msHeight,
		lines: lines.map((line) => ({
			...line,
			points: line.Values.map((value, index) => `${index * 2},${Math.max(0, Height - value * msHeight).toFixed(1)}`).join(" "),
		})),
	};
});
</script>

<template>
	<div class="stat-overlay cse-mono" aria-live="off">
		<div class="stat-overlay__panels">
			<template v-for="panel in c.Panels" :key="panel.Name">
				<div v-for="(row, index) in panel.Rows" :key="`${panel.Name}:${index}`" class="stat-overlay__row">
					<span v-if="row.Title" class="stat-overlay__title" :style="{ color: row.TitleColor }">{{ row.Title }}:&nbsp;&nbsp;&nbsp;</span>
					<span v-for="(cell, column) in row.Cells" :key="column" class="stat-overlay__cell" :style="{ color: cell.Color }">{{ cell.Text }}</span>
				</div>
			</template>
		</div>
		<svg v-if="graph" class="stat-overlay__graph" :width="Width" :height="Height" :viewBox="`0 0 ${Width} ${Height}`" role="img" aria-label="Frame times">
			<rect x="0" y="0" :width="Width" :height="Height" fill="rgba(0,0,0,0.5)" />
			<line x1="0" :y1="graph.target" :x2="Width" :y2="graph.target" stroke="rgb(255,255,255)" stroke-dasharray="4 3" stroke-width="1" />
			<polyline v-for="line in graph.lines" :key="line.Name" :points="line.points" fill="none" :stroke="line.Color" stroke-width="1" />
		</svg>
	</div>
</template>

<style>
.stat-overlay {
	position: absolute;
	inset: 0;
	pointer-events: none;
	font-size: 12px;
	line-height: 15px;
	text-shadow: 1px 1px 0 #000;
	white-space: pre;
}

/* Unreal's right-hand stats: from 110 px off the right edge, a fifth of the way down; earlier columns to the left of it */
.stat-overlay__panels {
	position: absolute;
	top: 20%;
	right: calc(110px - 12ch);
	display: flex;
	flex-direction: column;
	align-items: flex-end;
}

.stat-overlay__row {
	display: flex;
	justify-content: flex-end;
}

.stat-overlay__cell {
	width: 12ch;
}

/* stat unitgraph: at the bottom left */
.stat-overlay__graph {
	position: absolute;
	left: 80px;
	bottom: 50px;
}
</style>
