<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, inject, onUnmounted, provide, ref, watch } from "vue";
import { PanelRowMetrics } from "../Controls/ProfilerControllers";
import { EResizeEdge, CSWindowController, EWindowState } from "../Controls/WindowController";
import type { CSWindowManager } from "../Controls/WindowManager";
import type { CSCancelableEvent } from "../Core/EventHub";
import { UsePointerTracking } from "../Core/PointerTracking";
import { ForwardEvents, UseControl } from "../Core/UseControl";
import { PreviewShare, ZoneOf, type FDockZone } from "../Documents/DockTree";
import type { CSUiDocument } from "../Documents/UiDocument";
import { DesktopAreaKey, WindowChromeKey, WindowManagerKey } from "./Keys";

const props = defineProps<{ controller: CSWindowController; manager?: CSWindowManager; document?: CSUiDocument; dockId?: string; }>();
const emit = defineEmits<{
	move: [x: number, y: number]; resize: [width: number, height: number]; "state-change": [state: EWindowState];
	closing: [event: CSCancelableEvent]; close: []; activate: []; deactivate: [];
}>();

const c = UseControl(props.controller);
const panelChrome = computed(() => PanelRowMetrics(c.Preview, c.Size));
provide(WindowChromeKey, panelChrome);
const bodyStyle = computed(() => ({
	"--panel-scale": `${panelChrome.value.Scale}`,
	fontSize: `${Math.round(12 * panelChrome.value.Scale)}px`,
}));
ForwardEvents(c.Events, emit, ["move", "resize", "state-change", "closing", "close", "activate", "deactivate"]);
defineExpose({ controller: c });
const injected = inject(WindowManagerKey, undefined);
const manager = computed(() => props.manager ?? injected);
watch(manager, (next, previous) => {
	previous?.Remove(c);
	next?.Add(c);
}, { immediate: true });
onUnmounted(() => manager.value?.Remove(c));

/** Outside a WinDesktop, windows maximize to the browser window. */
const Area = inject(DesktopAreaKey, () => ({ Width: window.innerWidth, Height: window.innerHeight }));
const track = UsePointerTracking();

const Edges: { Edge: EResizeEdge; Name: string; }[] = [
	{ Edge: EResizeEdge.Top, Name: "top" }, { Edge: EResizeEdge.Bottom, Name: "bottom" },
	{ Edge: EResizeEdge.Left, Name: "left" }, { Edge: EResizeEdge.Right, Name: "right" },
	{ Edge: EResizeEdge.TopLeft, Name: "top-left" }, { Edge: EResizeEdge.TopRight, Name: "top-right" },
	{ Edge: EResizeEdge.BottomLeft, Name: "bottom-left" }, { Edge: EResizeEdge.BottomRight, Name: "bottom-right" },
];

const menu = ref(false);
watch(() => c.MenuButton, () => { menu.value = false; });
const previews = ["small", "medium", "large"] as const;
function CloseMenu(): void { menu.value = false; }

function OnTitlePointerDown(event: PointerEvent): void {
	if (event.button !== 0) return;
	event.preventDefault(); // no text selection while dragging the window
	const pane = (event.currentTarget as HTMLElement).closest(".win-split__pane");
	if (props.document && props.dockId && pane) {
		DockDrag(event);
		return;
	}
	c.BeginDrag(event.clientX, event.clientY);
	track((move) => c.DragTo(move.clientX, move.clientY), () => c.EndDrag());
}

/** Drags a docked panel: the preview shows the pane it will split, and the drop moves it there. */
function DockDrag(event: PointerEvent): void {
	const preview = document.createElement("div");
	preview.className = "win-dock-preview";
	preview.dataset.dockPreview = "";
	preview.hidden = true;
	document.body.append(preview);
	let target = "";
	let zone: FDockZone = "center";
	track((move) => {
		const hit = document.elementFromPoint(move.clientX, move.clientY)?.closest(".win-split__pane") as HTMLElement | null;
		const name = hit?.querySelector("[data-name]")?.getAttribute("data-name") ?? "";
		const rect = hit?.getBoundingClientRect();
		if (!hit || !rect || name === "" || name === props.dockId) {
			preview.hidden = true;
			target = "";
			return;
		}
		zone = ZoneOf(move.clientX - rect.left, move.clientY - rect.top, rect.width, rect.height);
		const share = PreviewShare(zone);
		preview.hidden = false;
		preview.dataset.zone = zone;
		preview.style.left = `${rect.left + share.x * rect.width}px`;
		preview.style.top = `${rect.top + share.y * rect.height}px`;
		preview.style.width = `${share.w * rect.width}px`;
		preview.style.height = `${share.h * rect.height}px`;
		target = name;
	}, () => {
		preview.remove();
		if (target !== "") props.document!.MoveDock(props.dockId!, target, zone);
	});
	void event;
}

function PickPreview(preview: string): void {
	c.SetChrome(preview, c.Size);
	menu.value = false;
}

function OnBorderPointerDown(event: PointerEvent, edge: EResizeEdge): void {
	if (event.button !== 0) return;
	event.preventDefault();
	c.BeginResize(edge, event.clientX, event.clientY);
	track((move) => c.ResizeTo(move.clientX, move.clientY), () => c.EndResize());
}

/** For a moment after maximize / restore / minimize the bounds animate (Windows 11); never during a drag. */
const settling = ref(false);
let settleTimer: ReturnType<typeof setTimeout> | undefined;
watch(() => c.State, () => {
	settling.value = true;
	clearTimeout(settleTimer);
	settleTimer = setTimeout(() => { settling.value = false; }, 300);
}, { flush: "sync" }); // every change counts, even two in one tick (restore, then maximize)
onUnmounted(() => clearTimeout(settleTimer));

function OnTitleDoubleClick(): void {
	if (c.Maximizable) c.ToggleMaximize(Area());
}
</script>

<template>
	<Transition name="win-window">
	<section
		v-if="!c.Closed && c.State !== EWindowState.Minimized && (c.Visible || c.KeepMountedWhenHidden)"
		v-show="c.Visible"
		class="win-window"
		:class="{ 'win-window--inactive': !c.Active, 'win-window--maximized': c.State === EWindowState.Maximized, 'win-window--frameless': c.Frameless, 'win-window--settling': settling }"
		:data-preview="c.Preview"
		:style="{ left: `${c.X}px`, top: `${c.Y}px`, width: `${c.Width}px`, height: `${c.Height}px`, zIndex: manager ? manager.ZIndexOf(c) : undefined, '--panel-size': `${c.Size}` }"
		role="dialog"
		:aria-label="c.Title"
		@pointerdown="manager?.Activate(c)"
	>
		<header v-if="!c.Frameless" class="win-window__titlebar" @pointerdown="OnTitlePointerDown" @dblclick="OnTitleDoubleClick">
			<span class="win-window__title">{{ c.Title }}</span>
			<button v-if="c.MenuButton" type="button" class="win-window__button win-window__button--menu" aria-label="Panel menu" :aria-expanded="menu" @pointerdown.stop @click="menu = !menu">⋮</button>
			<div v-if="c.MenuButton && menu" class="win-window__menu" @pointerdown.stop>
				<slot name="menu" :controller="c" :close="CloseMenu">
				<div class="win-window__previews">
					<button
						v-for="preview in previews"
						:key="preview"
						type="button"
						class="win-window__preview"
						:class="{ 'win-window__preview--on': c.Preview === preview }"
						:data-preview="preview"
						@click="PickPreview(preview)"
					><span :class="`win-window__sample win-window__sample--${preview}`" /></button>
				</div>
				<label class="win-window__size">Size
					<input type="range" min="0" max="100" :value="c.Size" @input="c.SetChrome(c.Preview, Number(($event.target as HTMLInputElement).value))">
				</label>
				</slot>
			</div>
			<button v-if="c.Minimizable" type="button" class="win-window__button win-window__button--minimize" aria-label="Minimize" @pointerdown.stop @click="c.Minimize()" />
			<button
				v-if="c.Maximizable"
				type="button"
				class="win-window__button"
				:class="c.State === EWindowState.Maximized ? 'win-window__button--restore' : 'win-window__button--maximize'"
				:aria-label="c.State === EWindowState.Maximized ? 'Restore' : 'Maximize'"
				@pointerdown.stop
				@click="c.ToggleMaximize(Area())"
			/>
			<button v-if="c.Closable" type="button" class="win-window__button win-window__button--close" aria-label="Close" @pointerdown.stop @click="c.RequestClose()" />
		</header>
		<div class="win-window__body" :data-preview="c.Preview" :style="bodyStyle">
			<slot />
		</div>
		<template v-if="c.Resizable && !c.Frameless && c.State === EWindowState.Normal">
			<div
				v-for="edge in Edges"
				:key="edge.Name"
				class="win-window__resize"
				:class="`win-window__resize--${edge.Name}`"
				@pointerdown.stop="OnBorderPointerDown($event, edge.Edge)"
			/>
		</template>
	</section>
	</Transition>
</template>
