<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { WindowChromeApi, WindowChromeState, WindowCommand } from "../../../../Common/DesktopShell/Source/WindowChrome";

import { UseKit } from "../Core/KitContext";

declare global { interface Window { cseWindow?: WindowChromeApi; } }
const props = withDefaults(defineProps<{ title: string; always?: boolean; canvas?: HTMLCanvasElement | null; controlsInMenu?: boolean; }>(), { always: false });
const native = window.cseWindow;
const kit = UseKit();
const backdrop = ref(false);
const state = ref<WindowChromeState>({ Maximized: false, Fullscreen: false });
const active = ref(true);
watch(computed(() => kit.Aero === true && !state.value.Fullscreen), async (enabled) => {
	if (native) {
		const result = await native.Command(enabled ? "aero" : "opaque");
		backdrop.value = result.Backdrop === true;
	}
}, { immediate: true });
const body = ref<HTMLElement | null>(null);
let observer: ResizeObserver | undefined;
let previousParent: ParentNode | null = null;
let nextSibling: Node | null = null;
async function Command(command: WindowCommand): Promise<void> {
	if (native) state.value = await native.Command(command);
}
const Refresh = (): void => { void Command("state"); };
const KeyDown = (event: KeyboardEvent): void => {
	if (!state.value.NativeCaption || event.key !== "F11" || event.repeat) return;
	event.preventDefault();
	void Command("fullscreen");
};
const Focus = (): void => { active.value = true; };
const Blur = (): void => { active.value = false; };
onMounted(() => {
	if (native && props.canvas) {
		previousParent = props.canvas.parentNode;
		nextSibling = props.canvas.nextSibling;
		body.value!.prepend(props.canvas);
		observer = new ResizeObserver(() => window.dispatchEvent(new Event("resize")));
		observer.observe(body.value!);
	}
	Refresh();
	window.addEventListener("resize", Refresh);
	window.addEventListener("keydown", KeyDown);
	window.addEventListener("focus", Focus);
	window.addEventListener("blur", Blur);
});
onBeforeUnmount(() => {
	observer?.disconnect();
	if (native && backdrop.value) void native.Command("opaque");
	if (props.canvas && previousParent) previousParent.insertBefore(props.canvas, nextSibling);
	window.removeEventListener("resize", Refresh);
	window.removeEventListener("keydown", KeyDown);
	window.removeEventListener("focus", Focus);
	window.removeEventListener("blur", Blur);
});
</script>

<template>
	<section v-if="native || always" class="win-window win-native-frame" :class="{ 'win-native-frame--game': canvas, 'win-native-frame--aero': backdrop, 'win-window--inactive': !active, 'win-native-frame--fullscreen': state.Fullscreen, 'win-native-frame--native-caption': state.NativeCaption, 'win-native-frame--menu-controls': controlsInMenu }">
		<header v-if="!state.Fullscreen && !state.NativeCaption && (!controlsInMenu || native)" class="win-window__titlebar win-native-frame__title" @dblclick="Command('maximize')">
			<span v-if="!controlsInMenu" class="win-window__title">{{ title }}</span>
			<template v-if="native">
				<button type="button" class="win-window__button win-window__button--minimize" aria-label="Minimize" @dblclick.stop @click="Command('minimize')" />
				<button type="button" class="win-window__button" :class="state.Maximized ? 'win-window__button--restore' : 'win-window__button--maximize'" :aria-label="state.Maximized ? 'Restore' : 'Maximize'" @dblclick.stop @click="Command('maximize')" />
				<button type="button" class="win-window__button win-window__button--close" aria-label="Close" @dblclick.stop @click="Command('close')" />
			</template>
		</header>
		<div ref="body" class="win-window__body win-native-frame__body"><slot /></div>
	</section>
	<slot v-else />
</template>

<style>
.win-root > .win-window.win-native-frame { position: relative; width: 100%; height: 100%; box-sizing: border-box; box-shadow: none; }
/* DWM owns the outer corners and caption. Do not clip or round its client surface. */
.win-root > .win-window.win-native-frame--native-caption { padding: 0; border: 0; border-radius: 0; }
.win-root > .win-native-frame--native-caption > .win-native-frame__body { border: 0; border-radius: 0; }
.win-native-frame__title { -webkit-app-region: drag; pointer-events: auto; }
.win-native-frame--game { pointer-events: none; }
.win-native-frame--game canvas { pointer-events: auto; }
.win-native-frame__title .win-window__button { -webkit-app-region: no-drag; }
.win-native-frame > .win-window__body.win-native-frame__body { position: relative; padding: 0; gap: 0; overflow: hidden; }
.win-root > .win-window.win-native-frame--menu-controls { padding: 0; border: 0; border-radius: 0; }
.win-root > .win-window.win-native-frame--menu-controls > .win-native-frame__title {
	position: absolute;
	inset: 0 0 auto auto;
	z-index: 2;
	height: 28px;
	width: max-content;
	margin: 0;
	padding: 0 4px;
	border: 0;
	border-radius: 0;
	background: transparent;
	box-shadow: none;
}
.win-root > .win-window.win-native-frame.win-native-frame--fullscreen { padding: 0; border: 0; border-radius: 0; }
.win-root > .win-native-frame.win-native-frame--fullscreen > .win-native-frame__body { border: 0; border-radius: 0; }
/* Only the native glass frame exposes the OS backdrop; its client area stays opaque. */
html:has(.win-native-frame--aero), body:has(.win-native-frame--aero), #app:has(.win-native-frame--aero), .win-root:has(> .win-native-frame--aero) { background: transparent !important; }
.win-native-frame--aero > .win-native-frame__body { background: var(--face, var(--kit-panel, #222)); }
</style>
