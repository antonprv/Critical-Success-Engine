<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from "vue";
import { WinLayoutView } from "@cse/ui";
import { WinDialogHost } from "@cse/ui";
import { ParseLayout, RememberedTheme, DefaultToolTheme, type ToolTheme, type UiLayout } from "@cse/ui";
import { WinThemeProvider } from "@cse/ui";
import { BuiltInWidgets } from "@cse/ui";
import { ExampleScripts } from "./Examples/LoginDialog";
import { BuildPlayerDocument, type PlayerLaunch } from "./UiPlayer";

const look = ref<ToolTheme>(RememberedTheme("UIDesigner") ?? DefaultToolTheme);
const document = shallowRef<ReturnType<typeof BuildPlayerDocument> | null>(null);
const dialogs = shallowRef<ReturnType<typeof BuildPlayerDocument>["Dialogs"] | null>(null);
const width = shallowRef(800);
const height = shallowRef(500);
let activeRun: number | undefined;
let activeLayout: string | undefined;

function Apply(payload: PlayerLaunch): void {
	const theme = payload.theme;
	if (theme && typeof theme === "object" && "Kit" in theme && "Theme" in theme) look.value = theme as ToolTheme;
	if (!document.value || payload.run === undefined || activeRun !== payload.run || activeLayout !== payload.layout) {
		document.value?.Dispose();
		const layout = ParseLayout(payload.layout) as UiLayout;
		const next = BuildPlayerDocument(layout, { Scripts: ExampleScripts(), Widgets: BuiltInWidgets });
		document.value = next;
		dialogs.value = next.Dialogs;
		activeRun = payload.run;
		activeLayout = payload.layout;
	}
	width.value = payload.viewport?.width ?? document.value.Layout.Root.Width;
	height.value = payload.viewport?.height ?? document.value.Layout.Root.Height;
	Measure();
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
	window.removeEventListener("resize", Measure);
	window.removeEventListener("message", OnMessage);
	document.value?.Dispose();
});

const host = window.cse?.designer;
if (host && "OnPlayerLayout" in host && typeof host.OnPlayerLayout === "function") host.OnPlayerLayout(Apply);
function OnMessage(event: MessageEvent): void {
	const data = event.data as { type?: string; payload?: PlayerLaunch; } | null;
	if (data?.type === "cse-player" && data.payload) Apply(data.payload);
}
window.addEventListener("message", OnMessage);
</script>

<template>
	<WinThemeProvider :theme="look.Theme" :kit="look.Kit" :tailwind="look.Tailwind" class="ui-player-root">
		<div ref="root" class="ui-player">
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
