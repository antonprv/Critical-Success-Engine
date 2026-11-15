<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, inject, provide, useSlots, type Slots, type VNode } from "vue";
import { PreviewShare, UsePointerTracking, ZoneOf, type DockItem, type DockZone } from "@cse/ui";

const props = withDefaults(defineProps<{ node: DockItem; floating?: boolean; edges?: boolean; }>(), { floating: false, edges: false });
const emit = defineEmits<{ move: [source: string, target: string, zone: DockZone]; close: [name: string]; edge: [name: string, edge: string]; "open-edge": [name: string]; }>();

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
const preview = computed(() => String(props.node.Props["Preview"] ?? "list"));
function CloseMenu(): void { props.node.Props["Menu"] = false; }
const menuBody = computed(() => {
	const slot = bodies[`${props.node.Name}-menu`];
	return slot ? { render: () => slot({ node: props.node, close: CloseMenu }) } : null;
});
const view = computed(() => ({ small: "list", medium: "tiles", large: "columns" })[preview.value as "small" | "medium" | "large"] ?? preview.value);
const allViews = [{ Id: "list", Label: "List" }, { Id: "tiles", Label: "Tiles" }, { Id: "columns", Label: "Columns" }];
const views = computed(() => allViews.filter((mode) => Array.isArray(props.node.Props["Views"]) && props.node.Props["Views"].includes(mode.Id)));
const sizesTiles = computed(() => props.node.Name === "palette" && view.value === "tiles");
const size = computed(() => Number(props.node.Props["Size"] ?? 50));
const shown = computed(() => {
	const children = props.node.Children;
	if (!children) return [];
	return children.filter((child) => child.Props["AutoHide"] !== "left" && child.Props["AutoHide"] !== "bottom");
});

function CollectRails(node: DockItem, found: DockItem[]): void {
	const edge = node.Props["AutoHide"];
	if (edge === "left" || edge === "bottom") found.push(node);
	for (const child of node.Children ?? []) CollectRails(child, found);
}
const rails = computed(() => {
	const found: DockItem[] = [];
	if (props.edges) CollectRails(props.node, found);
	return found;
});
const openRail = computed(() => rails.value.find((panel) => panel.Props["Open"] === true) ?? null);

function Flex(child: DockItem): string {
	return `${weights.value[props.node.Children!.indexOf(child)]} 1 0`;
}

function OnFrame(event: PointerEvent): void {
	const visible = shown.value.length;
	void visible;
	const open = rails.value.find((panel) => panel.Props["Open"] === true);
	if (!props.edges || open === undefined) return;
	const target = event.target as HTMLElement;
	if (target.closest(".win-dock__flyout, .win-dock__tab, .win-window__menu")) return;
	emit("open-edge", "");
}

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
	const left = props.node.Children!.indexOf(shown.value[index]!);
	const right = props.node.Children!.indexOf(shown.value[index + 1]!);
	const base = weights.value.slice();
	track((move) => {
		const at = across ? move.clientY : move.clientX;
		const share = Math.min(0.92, Math.max(0.08, (before + at - start) / pair));
		const sum = base[left]! + base[right]!;
		const next = base.slice();
		next[left] = sum * share;
		next[right] = sum - next[left]!;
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
	const panel = (event.currentTarget as HTMLElement).closest(".win-dock__panel") as HTMLElement;
	panel.classList.add("win-dock__panel--lifting");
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
		panel.classList.remove("win-dock__panel--lifting");
		panel.classList.add("win-dock__panel--settling");
		if (target !== "") emit("move", props.node.Name, target, zone);
	});
}

function Raise(child: DockItem): void {
	for (const panel of props.node.Children!) panel.Props["Z"] = panel === child ? 3 : 1;
}
</script>

<template>
	<div class="win-dock-frame" @pointerdown="OnFrame">
	<div v-if="node.Type === 'split'" class="win-dock" :class="node.Props['Axis'] === 'vertical' ? 'win-dock--column' : 'win-dock--row'" :data-dock-split="node.Name">
		<template v-for="(child, index) in shown" :key="child.Name">
			<div
				v-if="index > 0"
				class="win-splitter"
				:class="node.Props['Axis'] === 'vertical' ? 'win-splitter--horizontal' : 'win-splitter--vertical'"
				role="separator"
				@pointerdown="OnSash($event, index - 1)"
			/>
			<WinDock class="win-dock__pane" :style="{ flex: Flex(child) }" :node="child" @move="(source, target, zone) => emit('move', source, target, zone)" @close="(name) => emit('close', name)" @edge="(name, edge) => emit('edge', name, edge)" />
		</template>
	</div>
	<div v-else-if="node.Type === 'float'" class="win-dock win-dock--float">
		<WinDock
			v-for="child in shown"
			:key="child.Name"
			floating
			class="win-dock__panel"
			:node="child"
			:style="{ left: `${Number(child.Props['X'] ?? 12)}px`, top: `${Number(child.Props['Y'] ?? 12)}px`, zIndex: Number(child.Props['Z'] ?? 1) }"
			@close="(name) => emit('close', name)"
			@edge="(name, edge) => emit('edge', name, edge)"
		/>
		<div class="win-dock__tabs">
			<button v-for="child in shown" :key="child.Name" type="button" class="win-tab" :data-dock-tab="child.Name" @click="Raise(child)">{{ child.Props["Title"] }}</button>
		</div>
	</div>
	<section v-else class="win-dock__panel" :data-dock="node.Name" :data-preview="preview" :data-view="view" :style="sizesTiles ? { '--panel-tile': `${56 + size * 0.8}px` } : undefined">
		<header class="win-dock__title" @pointerdown="OnTitle">
			<span>{{ title }}</span>
			<button type="button" class="win-window__button win-window__button--menu" aria-label="Panel menu" :aria-expanded="node.Props['Menu'] === true" @pointerdown.stop @click="node.Props['Menu'] = node.Props['Menu'] !== true">⋮</button>
			<button type="button" aria-label="Close" @pointerdown.stop @click="emit('close', node.Name)">×</button>
			<div v-if="node.Props['Menu'] === true" class="win-window__menu" @pointerdown.stop>
			<component :is="menuBody" v-if="menuBody" />
			<template v-else>
			<div v-if="views.length > 1" class="win-window__previews">
				<button v-for="mode in views" :key="mode.Id" type="button" class="win-window__preview" :data-preview="mode.Id" :aria-label="mode.Label" :aria-pressed="view === mode.Id" @click="node.Props['Preview'] = mode.Id; node.Props['Menu'] = false">
					<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">
						<path v-if="mode.Id === 'list'" d="M3 5h2m3 0h13M3 12h2m3 0h13M3 19h2m3 0h13" />
						<path v-else-if="mode.Id === 'tiles'" d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
						<path v-else d="M2 4h8M2 9h8M2 14h8M14 4h8M14 9h8M14 14h8M4 21h16m-3-3 3 3-3 3" />
					</svg>
				</button>
			</div>
			<label v-if="sizesTiles" class="win-window__size">Tile size
				<input type="range" min="0" max="100" :value="size" @input="node.Props['Size'] = Number(($event.target as HTMLInputElement).value)">
			</label>
			<button type="button" class="win-window__edge" data-edge="left" @click="emit('edge', node.Name, 'left'); node.Props['Menu'] = false">Vertical tab</button>
			<button type="button" class="win-window__edge" data-edge="bottom" @click="emit('edge', node.Name, 'bottom'); node.Props['Menu'] = false">Horizontal tab</button>
			<button v-if="node.Props['AutoHide']" type="button" class="win-window__edge" data-edge="dock" @click="emit('edge', node.Name, ''); node.Props['Menu'] = false">Dock</button>
			</template>
			</div>
		</header>
		<div class="win-dock__body">
			<component :is="body" v-if="body" />
		</div>
	</section>
	<div v-if="edges && rails.some((panel) => panel.Props['AutoHide'] === 'left')" class="win-dock__rail win-dock__rail--left">
		<button v-for="panel in rails.filter((item) => item.Props['AutoHide'] === 'left')" :key="panel.Name" type="button" class="win-dock__tab" :data-edge-tab="panel.Name" @click="emit('open-edge', panel.Name)">{{ panel.Props["Title"] }}</button>
	</div>
	<div v-if="edges && rails.some((panel) => panel.Props['AutoHide'] === 'bottom')" class="win-dock__rail win-dock__rail--bottom">
		<button v-for="panel in rails.filter((item) => item.Props['AutoHide'] === 'bottom')" :key="panel.Name" type="button" class="win-dock__tab" :data-edge-tab="panel.Name" @click="emit('open-edge', panel.Name)">{{ panel.Props["Title"] }}</button>
	</div>
	<div v-if="edges && openRail" class="win-dock__flyout" :class="openRail.Props['AutoHide'] === 'bottom' ? 'win-dock__flyout--bottom' : 'win-dock__flyout--left'">
		<WinDock :node="openRail" @close="(name) => emit('close', name)" @edge="(name, edge) => emit('edge', name, edge)" />
	</div>
	</div>
</template>

<style>
.win-dock { display: flex; min-width: 0; min-height: 0; flex: 1; }
.win-dock--row { flex-direction: row; }
.win-dock--column { flex-direction: column; }
.win-dock__pane { display: flex; min-width: 0; min-height: 0; transition: flex-basis 200ms ease, max-width 200ms ease, opacity 180ms ease; }
.win-splitter { transition: flex-basis 200ms ease, width 200ms ease, opacity 180ms ease; }
.win-dock--hide-side > .win-dock--row > .win-dock__pane:first-child { flex: 0 0 0px !important; max-width: 0; opacity: 0; overflow: hidden; }
.win-dock--hide-side > .win-dock--row > .win-splitter:first-of-type { flex-basis: 0; width: 0; opacity: 0; overflow: hidden; }
.win-dock__panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; flex: 1; overflow: hidden; background: var(--d-panel, var(--kit-panel, Canvas)); color: var(--d-ink, inherit); }
.win-dock__panel:has(.win-window__menu) { overflow: visible; z-index: 5; }
.win-dock__title { position: relative; display: flex; flex: 0 0 auto; align-items: center; gap: 4px; height: 24px; padding: 0 6px; cursor: grab; background: var(--d-selected, var(--kit-selected, #378ef0)); color: var(--d-selected-ink, #fff); }
.win-dock-preview { transition: left 120ms ease, top 120ms ease, width 120ms ease, height 120ms ease; }
.win-dock__panel--lifting { opacity: 0.55; transform: scale(0.96); }
.win-dock__panel--settling { transition: transform 180ms ease, opacity 180ms ease; }
.win-dock__title > span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.win-dock__body { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.win-dock__body > * { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; min-height: 0; }
.win-dock--float { position: relative; display: block; }
.win-dock--float > .win-dock__panel { position: absolute; width: 260px; max-height: 70%; }
.win-dock__tabs { position: absolute; left: 0; right: 0; bottom: 0; display: flex; gap: 4px; padding: 4px; }
.win-dock-frame { position: relative; display: flex; flex: 1; min-width: 0; min-height: 0; }
.win-dock-frame > .win-dock { flex: 1; }
.win-dock__rail { position: absolute; z-index: 8; display: flex; gap: 2px; }
.win-dock__rail--left { left: 0; top: 0; bottom: 0; flex-direction: column; }
.win-dock__rail--bottom { left: 0; right: 0; bottom: 0; flex-direction: row; }
.win-dock__tab { height: 22px; padding: 0 8px; border: 1px solid var(--d-line, #888); background: var(--d-panel, Canvas); color: var(--d-ink, inherit); }
.win-dock__rail--left .win-dock__tab { writing-mode: vertical-rl; transform: rotate(180deg); height: auto; padding: 8px 2px; }
.win-dock__flyout { position: absolute; z-index: 9; display: flex; background: var(--d-panel, Canvas); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28); }
.win-dock__flyout--left { left: 28px; top: 0; bottom: 28px; width: 280px; }
.win-dock__flyout--bottom { left: 0; right: 0; bottom: 26px; height: 220px; }
.win-window__edge { display: block; width: 100%; text-align: left; }
</style>
