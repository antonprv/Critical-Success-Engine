<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, inject, provide, useSlots, type Slots, type VNode } from "vue";
import { PreviewShare, UsePointerTracking, ZoneOf, type DockItem, type DockZone } from "@cse/ui";

const props = withDefaults(defineProps<{ node: DockItem; floating?: boolean; }>(), { floating: false });
const emit = defineEmits<{ move: [source: string, target: string, zone: DockZone]; close: [name: string]; }>();

const ownSlots = useSlots();
const given = inject<Slots | null>("dock-slots", null);
if (!given) provide("dock-slots", ownSlots);
const bodies = given ?? ownSlots;
const track = UsePointerTracking();

const title = computed(() => String(props.node.Props["Title"] ?? props.node.Name));
const weights = computed(() => {
	const raw = props.node.Props["Weights"];
	const givenWeights = Array.isArray(raw) ? raw.filter((value): value is number => typeof value === "number" && value > 0) : [];
	while (givenWeights.length < props.node.Children!.length) givenWeights.push(1);
	return givenWeights;
});
const body = computed(() => {
	const slot = bodies[props.node.Name] as (() => VNode[]) | undefined;
	return slot ? { render: () => slot() } : null;
});
const preview = computed(() => String(props.node.Props["Preview"] ?? "medium"));
const size = computed(() => Number(props.node.Props["Size"] ?? 50));

function OnSash(event: PointerEvent, index: number): void {
	if (event.button !== 0) return;
	event.preventDefault();
	const bar = event.currentTarget as HTMLElement;
	const panes = [...bar.parentElement!.querySelectorAll(":scope > .win-dock__pane")] as HTMLElement[];
	const across = props.node.Props["Axis"] === "vertical";
	const start = across ? event.clientY : event.clientX;
	const measure = (pane: HTMLElement): number => across ? pane.getBoundingClientRect().height : pane.getBoundingClientRect().width;
	const pair = measure(panes[index]!) + measure(panes[index + 1]!);
	if (pair <= 0) return;
	const before = measure(panes[index]!);
	const base = weights.value.slice();
	track((move) => {
		const at = across ? move.clientY : move.clientX;
		const share = Math.min(0.92, Math.max(0.08, (before + at - start) / pair));
		const sum = base[index]! + base[index + 1]!;
		const next = base.slice();
		next[index] = sum * share;
		next[index + 1] = sum - next[index]!;
		props.node.Props["Weights"] = next;
	}, () => undefined);
}

function OnTitle(event: PointerEvent): void {
	if (event.button !== 0) return;
	event.preventDefault();
	if (props.floating) {
		const start = { x: Number(props.node.Props["X"] ?? 12), y: Number(props.node.Props["Y"] ?? 12), px: event.clientX, py: event.clientY };
		const host = (event.currentTarget as HTMLElement).closest(".win-dock--float") as HTMLElement;
		const panel = (event.currentTarget as HTMLElement).closest(".win-dock__panel") as HTMLElement;
		track((move) => {
			const maxX = Math.max(0, host.clientWidth - panel.offsetWidth);
			const maxY = Math.max(0, host.clientHeight - 28);
			props.node.Props["X"] = Math.min(maxX, Math.max(0, start.x + move.clientX - start.px));
			props.node.Props["Y"] = Math.min(maxY, Math.max(0, start.y + move.clientY - start.py));
		}, () => undefined);
		return;
	}
	const ghost = document.createElement("div");
	ghost.className = "win-dock-preview";
	ghost.hidden = true;
	document.body.append(ghost);
	let target = "";
	let zone: DockZone = "center";
	track((move) => {
		const hit = document.elementFromPoint(move.clientX, move.clientY)?.closest("[data-dock]") as HTMLElement | null;
		const name = hit?.dataset["dock"] ?? "";
		if (!hit || name === "" || name === props.node.Name) {
			ghost.hidden = true;
			target = "";
			return;
		}
		const rect = hit.getBoundingClientRect();
		zone = ZoneOf(move.clientX - rect.left, move.clientY - rect.top, rect.width, rect.height);
		const share = PreviewShare(zone);
		ghost.hidden = false;
		ghost.dataset["zone"] = zone;
		ghost.style.left = `${rect.left + share.x * rect.width}px`;
		ghost.style.top = `${rect.top + share.y * rect.height}px`;
		ghost.style.width = `${share.w * rect.width}px`;
		ghost.style.height = `${share.h * rect.height}px`;
		target = name;
	}, () => {
		ghost.remove();
		if (target !== "") emit("move", props.node.Name, target, zone);
	});
}

function Raise(child: DockItem): void {
	for (const panel of props.node.Children!) panel.Props["Z"] = panel === child ? 3 : 1;
}
</script>

<template>
	<div v-if="node.Type === 'split'" class="win-dock" :class="node.Props['Axis'] === 'vertical' ? 'win-dock--column' : 'win-dock--row'" :data-dock-split="node.Name">
		<template v-for="(child, index) in node.Children" :key="child.Name">
			<div
				v-if="index > 0"
				class="win-splitter"
				:class="node.Props['Axis'] === 'vertical' ? 'win-splitter--horizontal' : 'win-splitter--vertical'"
				role="separator"
				@pointerdown="OnSash($event, index - 1)"
			/>
			<WinDock class="win-dock__pane" :style="{ flex: `${weights[index]} 1 0` }" :node="child" @move="(source, target, zone) => emit('move', source, target, zone)" @close="(name) => emit('close', name)" />
		</template>
	</div>
	<div v-else-if="node.Type === 'float'" class="win-dock win-dock--float">
		<WinDock
			v-for="child in node.Children"
			:key="child.Name"
			floating
			class="win-dock__panel"
			:node="child"
			:style="{ left: `${Number(child.Props['X'] ?? 12)}px`, top: `${Number(child.Props['Y'] ?? 12)}px`, zIndex: Number(child.Props['Z'] ?? 1) }"
			@close="(name) => emit('close', name)"
		/>
		<div class="win-dock__tabs">
			<button v-for="child in node.Children" :key="child.Name" type="button" class="win-tab" :data-dock-tab="child.Name" @click="Raise(child)">{{ child.Props["Title"] }}</button>
		</div>
	</div>
	<section v-else class="win-dock__panel" :data-dock="node.Name" :data-preview="preview" :style="{ fontSize: `${12 + (size - 50) * 0.04}px` }">
		<header class="win-dock__title" @pointerdown="OnTitle">
			<span>{{ title }}</span>
			<button type="button" class="win-window__button win-window__button--menu" aria-label="Panel menu" @pointerdown.stop @click="node.Props['Menu'] = node.Props['Menu'] !== true">⋮</button>
			<button type="button" aria-label="Close" @pointerdown.stop @click="emit('close', node.Name)">×</button>
		</header>
		<div v-if="node.Props['Menu'] === true" class="win-window__menu" @pointerdown.stop>
			<div class="win-window__previews">
				<button v-for="kind in (['small', 'medium', 'large'] as const)" :key="kind" type="button" class="win-window__preview" :data-preview="kind" @click="node.Props['Preview'] = kind; node.Props['Menu'] = false"><span :class="`win-window__sample win-window__sample--${kind}`" /></button>
			</div>
			<label class="win-window__size">Size
				<input type="range" min="0" max="100" :value="size" @input="node.Props['Size'] = Number(($event.target as HTMLInputElement).value)">
			</label>
		</div>
		<div class="win-dock__body">
			<component :is="body" v-if="body" />
		</div>
	</section>
</template>

<style>
.win-dock { display: flex; min-width: 0; min-height: 0; flex: 1; }
.win-dock--row { flex-direction: row; }
.win-dock--column { flex-direction: column; }
.win-dock__pane { display: flex; min-width: 0; min-height: 0; }
.win-dock__panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; flex: 1; overflow: hidden; background: var(--d-panel, var(--kit-panel, Canvas)); color: var(--d-ink, inherit); }
.win-dock__title { display: flex; flex: 0 0 auto; align-items: center; gap: 4px; height: 24px; padding: 0 6px; cursor: grab; background: var(--d-selected, var(--kit-selected, #378ef0)); color: var(--d-selected-ink, #fff); }
.win-dock__title > span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.win-dock__body { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.win-dock__body > * { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; min-height: 0; }
.win-dock--float { position: relative; display: block; }
.win-dock--float > .win-dock__panel { position: absolute; width: 260px; max-height: 70%; }
.win-dock__tabs { position: absolute; left: 0; right: 0; bottom: 0; display: flex; gap: 4px; padding: 4px; }
</style>
