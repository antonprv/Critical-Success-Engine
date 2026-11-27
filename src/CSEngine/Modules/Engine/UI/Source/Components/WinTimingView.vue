<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, ref } from "vue";
import "../Styles/Fonts/JetBrainsMono/JetBrainsMono.css";
import { ProfilerColors, ProfilerSurfaceOf, CSTimingViewController } from "../Controls/ProfilerControllers";
import { UseKit } from "../Core/KitContext";
import { UseControl } from "../Core/UseControl";
import { UsePanelChrome } from "./UsePanelChrome";
import { UseWidth } from "./UseWidth";

const props = defineProps<{ controller?: CSTimingViewController; }>();
const c = UseControl(props.controller ?? new CSTimingViewController());
defineExpose({ controller: c });

const root = ref<HTMLElement | null>(null);
const width = UseWidth(root);
const chrome = UsePanelChrome();
const boxes = computed(() => c.Boxes(width.value));
const ticks = computed(() => c.Ticks(width.value));
const height = computed(() => chrome.value.Ruler + c.Height(chrome.value));
const selected = computed(() => c.SelectedSpan);
const infoFont = computed(() => `${chrome.value.Label}px`);
const kit = UseKit();
const surface = computed(() => ProfilerSurfaceOf(kit.Dark));

let dragFrom: number | null = null;

/** The wheel zooms around the cursor (Insights' Ctrl isn't needed: the view has no vertical scroll of its own). */
function OnWheel(event: WheelEvent): void {
	const left = root.value!.getBoundingClientRect().left;
	c.Zoom(event.deltaY > 0 ? 1.25 : 0.8, Math.min(1, Math.max(0, (event.clientX - left) / width.value)));
}

function OnDown(event: PointerEvent): void { dragFrom = event.clientX; }
function OnMove(event: PointerEvent): void {
	if (dragFrom === null) return;
	c.Pan(-(event.clientX - dragFrom) / width.value);
	dragFrom = event.clientX;
}
function OnUp(): void { dragFrom = null; }
</script>

<template>
	<div ref="root" class="timing-view cse-mono" @wheel.prevent="OnWheel" @pointerdown="OnDown" @pointermove="OnMove" @pointerup="OnUp" @pointerleave="OnUp">
		<svg :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`" role="img" aria-label="Timing">
			<rect x="0" y="0" :width="width" :height="height" :fill="surface.Background" />
			<g class="timing-view__ruler">
				<rect x="0" y="0" :width="width" :height="chrome.Ruler" :fill="surface.Panel" />
				<g v-for="tick in ticks" :key="tick.X">
					<line :x1="tick.X" y1="0" :x2="tick.X" :y2="height" :stroke="surface.Grid" />
					<text :x="tick.X + 3" :y="chrome.Ruler - 6" :fill="surface.Faded" :font-size="chrome.SpanLabel">{{ tick.Label }}</text>
				</g>
			</g>
			<g v-for="(track, t) in c.Tracks" :key="track.Thread" :transform="`translate(0 ${chrome.Ruler + c.TrackTop(t, chrome)})`">
				<rect x="0" y="0" :width="width" :height="chrome.TrackHeader" :fill="surface.Panel" />
				<text x="4" :y="chrome.TrackHeader - 5" :fill="surface.Text" :font-size="chrome.Label">{{ track.Thread }}</text>
			</g>
			<g v-for="box in boxes" :key="`${box.Track}:${box.Span}`" :transform="`translate(${box.X} ${chrome.Ruler + c.TrackTop(box.Track, chrome) + chrome.TrackHeader + box.Row * chrome.RowHeight})`">
				<rect
					class="timing-view__box"
					x="0"
					y="0"
					:width="box.Width"
					:height="chrome.RowHeight - 1"
					:fill="c.Selected?.Track === box.Track && c.Selected?.Span === box.Span ? ProfilerColors.Selected : box.Color"
					@click.stop="c.Select(box.Track, box.Span)"
				/>
				<text v-if="box.Width > 40 && box.Merged === 1" x="3" :y="chrome.RowHeight - 4" fill="rgb(0,0,0)" :font-size="chrome.SpanLabel">{{ box.Name }}</text>
			</g>
			<line
				v-for="(marker, index) in c.Markers"
				:key="`m${index}`"
				:x1="c.X(marker.At, width)"
				:x2="c.X(marker.At, width)"
				:y1="chrome.Ruler"
				:y2="height"
				:stroke="marker.Color"
			><title>{{ marker.Label }}</title></line>
		</svg>
		<div v-if="selected" class="timing-view__info" :style="{ fontSize: infoFont }">{{ selected.Name }} - {{ selected.Ms.toFixed(3) }} ms at {{ selected.Start.toFixed(3) }} ms</div>
	</div>
</template>

<style>
.timing-view {
	position: relative;
	width: 100%;
	height: 100%;
	overflow: hidden auto;
	background: v-bind("surface.Background");
	user-select: none;
	touch-action: none;
}

.timing-view__box {
	cursor: pointer;
}

.timing-view__info {
	position: sticky;
	bottom: 0;
	padding: 2px 6px;
	background: v-bind("surface.Panel");
	color: v-bind("surface.Text");
	font-size: v-bind("infoFont");
}
</style>
