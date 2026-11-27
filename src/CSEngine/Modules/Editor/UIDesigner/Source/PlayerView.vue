<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from "vue";
import { WinLayoutView } from "@cse/ui";
import { WinDialogHost } from "@cse/ui";
import { ParseLayout, RememberedTheme, DefaultToolTheme, type FToolTheme, type FUiLayout } from "@cse/ui";
import { WinThemeProvider } from "@cse/ui";
import { LoadComponentBundle, BuiltInWidgets } from "@cse/ui";
import { ExampleScripts } from "./Examples/LoginDialog";
import { BuildPlayerDocument, type FPlayerLaunch } from "./UiPlayer";

const look = ref<FToolTheme>(RememberedTheme("UIDesigner") ?? DefaultToolTheme);
const document = shallowRef<ReturnType<typeof BuildPlayerDocument> | null>(null);
const dialogs = shallowRef<ReturnType<typeof BuildPlayerDocument>["Dialogs"] | null>(null);
const width = shallowRef(800);
const height = shallowRef(500);
let activeRun: number | undefined;
let activeLayout: string | undefined;

let componentSet: Awaited<ReturnType<typeof LoadComponentBundle>> | undefined;
let generation = 0;
const problem = ref("");
async function Apply(payload: FPlayerLaunch): Promise<void> {
	const request = ++generation;
	try {
		const theme = payload.theme;
		if (theme && typeof theme === "object" && "Kit" in theme && "Theme" in theme) look.value = theme as FToolTheme;
		if (!document.value || payload.run === undefined || activeRun !== payload.run || activeLayout !== payload.layout) {
			const loaded = payload.components ? await LoadComponentBundle(payload.components) : undefined;
			if (request !== generation) { loaded?.Dispose(); return; }
			const widgets = loaded?.Widgets ?? BuiltInWidgets;
			let next: ReturnType<typeof BuildPlayerDocument>;
			try { next = BuildPlayerDocument(ParseLayout(payload.layout, widgets) as FUiLayout, { Scripts: ExampleScripts(), Widgets: widgets }); }
			catch (error) { loaded?.Dispose(); throw error; }
			document.value?.Dispose();
			componentSet?.Dispose();
			componentSet = loaded;
			document.value = next;
			dialogs.value = next.Dialogs;
			activeRun = payload.run;
			activeLayout = payload.layout;
		}
		width.value = payload.viewport?.width ?? document.value.Layout.Root.Width;
		height.value = payload.viewport?.height ?? document.value.Layout.Root.Height;
		Measure();
		problem.value = "";
	} catch (error) {
		if (request === generation) problem.value = `Could not load preview: ${error instanceof Error ? error.message : String(error)}`;
	}
}

const root = ref<HTMLElement>();
const scale = ref(1);
function Measure(): void {
	const box = root.value as HTMLElement;
	if (!box) return;
	const next = Math.min(box.clientWidth / width.value, box.clientHeight / height.value);
	if (next > 0) scale.value = next;
}
const fitStyle = computed(() => ({ width: `${width.value}px`, height: `${height.value}px`, transform: `scale(${scale.value})` }));
onMounted(() => {
	Measure();
	window.addEventListener("resize", Measure);
});
onUnmounted(() => {
	generation++;
	window.removeEventListener("resize", Measure);
	window.removeEventListener("message", OnMessage);
	document.value?.Dispose();
	componentSet?.Dispose();
});

const host = window.cse?.designer;
if (host && "OnPlayerLayout" in host && typeof host.OnPlayerLayout === "function") host.OnPlayerLayout(Apply);
function OnMessage(event: MessageEvent): void {
	const data = event.data as { type?: string; payload?: FPlayerLaunch; } | null;
	if (data?.type === "cse-player" && data.payload) Apply(data.payload);
}
window.addEventListener("message", OnMessage);
</script>

<template>
	<WinThemeProvider :theme="look.Theme" :kit="look.Kit" :tailwind="look.Tailwind" class="ui-player-root">
		<div ref="root" class="ui-player">
			<p v-if="problem" role="alert">{{ problem }}</p>
			<div v-if="document" class="ui-player__fit" :style="fitStyle">
				<WinLayoutView :document="document" :width="width" :height="height" />
				<WinDialogHost v-if="dialogs" :service="dialogs" />
			</div>
		</div>
	</WinThemeProvider>
</template>

<style scoped>
.ui-player-root, .ui-player { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; overflow: hidden; }
.ui-player__fit { position: relative; flex: 0 0 auto; transform-origin: center; }
</style>
