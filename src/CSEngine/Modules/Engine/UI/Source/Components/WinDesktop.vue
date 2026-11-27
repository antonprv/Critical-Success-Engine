<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, provide, ref } from "vue";
import type { FArea, CSWindowController } from "../Controls/WindowController";
import { CSWindowManager } from "../Controls/WindowManager";
import { UseControl } from "../Core/UseControl";
import { DesktopAreaKey, WindowManagerKey } from "./Keys";

const props = defineProps<{ manager?: CSWindowManager; }>();

const m = UseControl(props.manager ?? new CSWindowManager());
const area = ref<HTMLElement>();

function Area(): FArea {
	return { Width: area.value!.clientWidth, Height: area.value!.clientHeight };
}

provide(DesktopAreaKey, Area);
provide(WindowManagerKey, m);
defineExpose({ manager: m, Area });

/** A hidden panel is not a taskbar tab. Minimized windows stay: the tab is how they come back. */
const shown = computed(() => m.TaskOrder.filter((window) => window.Visible && !window.Closed));

/** The taskbar's rule: clicking the active window's button minimizes it, any other button brings that window up. */
function OnTaskClick(window: CSWindowController): void {
	if (window === m.ActiveWindow) window.Minimize();
	else m.Activate(window);
}
</script>

<template>
	<div class="win-desktop">
		<div ref="area" class="win-desktop__area">
			<slot :manager="m" />
		</div>
		<div class="win-taskbar" role="toolbar" aria-label="Taskbar">
			<button
				v-for="(window, index) in shown"
				:key="index"
				type="button"
				class="win-taskbar__button"
				:class="{ 'win-taskbar__button--active': window === m.ActiveWindow }"
				@click="OnTaskClick(window)"
			>
				{{ window.Title }}
			</button>
		</div>
	</div>
</template>
