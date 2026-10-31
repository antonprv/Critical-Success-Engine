<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, ref } from "vue";
import "../Styles/Fonts/JetBrainsMono/JetBrainsMono.css";
import { FrameTrackController, ProfilerColors, ProfilerSurfaceOf } from "../Controls/ProfilerControllers";
import { UseKit } from "../Core/KitContext";
import { UseControl } from "../Core/UseControl";
import { UseWidth } from "./UseWidth";

const props = defineProps<{ controller?: FrameTrackController; }>();
const c = UseControl(props.controller ?? new FrameTrackController());
defineExpose({ controller: c });
const kit = UseKit();
const surface = computed(() => ProfilerSurfaceOf(kit.Dark));

const root = ref<HTMLElement | null>(null);
const width = UseWidth(root);
const Height = 80;
const bars = computed(() => c.Bars(width.value));
const y = (ms: number) => Height - Math.min(1, ms / c.ScaleMs) * Height;
const colors = { "": ProfilerColors.Frame, "1%": ProfilerColors.Low1, "0.1%": ProfilerColors.Low01 } as const;
</script>

<template>
	<div ref="root" class="frame-track cse-mono">
		<svg :width="width" :height="Height" :viewBox="`0 0 ${width} ${Height}`" role="img" aria-label="Frames">
			<rect x="0" y="0" :width="width" :height="Height" :fill="surface.Background" />
			<rect
				v-for="bar in bars"
				:key="bar.X"
				class="frame-track__bar"
				:x="bar.X"
				:y="y(bar.Ms)"
				:width="bar.Width"
				:height="Height - y(bar.Ms)"
				:fill="c.Frames[c.Selected]?.Index === bar.Index ? ProfilerColors.Selected : colors[bar.Drop]"
				@click="c.Select(c.Frames.findIndex((frame) => frame.Index === bar.Index))"
			/>
			<line x1="0" :y1="y(c.TargetMs)" :x2="width" :y2="y(c.TargetMs)" :stroke="ProfilerColors.Target" stroke-dasharray="4 3" />
			<text x="4" y="12" :fill="surface.Text" font-size="11">{{ c.ScaleMs.toFixed(1) }} ms</text>
		</svg>
	</div>
</template>

<style>
.frame-track {
	width: 100%;
	height: 100%;
	overflow: hidden;
	background: v-bind("surface.Background");
}

.frame-track__bar {
	cursor: pointer;
}
</style>
