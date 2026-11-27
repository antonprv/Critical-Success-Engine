<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { onUnmounted } from "vue";
import { DefaultToolThemeIndex, ToolThemes, WinThemeProvider, WinNativeFrame, RememberedTheme, CSUiDocument, ParseLayout, WinLayoutView, type CSButtonController, type CSLabelController } from "@cse/ui";
import Layout from "./ProjectError.ui.json?raw";
const props = defineProps<{ message: string; retry: () => void; choose: () => void; }>();
const look = RememberedTheme("UIDesigner") ?? ToolThemes[DefaultToolThemeIndex]!;
const document = new CSUiDocument(ParseLayout(Layout));
document.Controller<CSLabelController>("Details").Label = props.message;
document.Controller<CSButtonController>("Reload").Events.On("click", props.retry);
document.Controller<CSButtonController>("Choose").Events.On("click", props.choose);
onUnmounted(() => document.Dispose());
</script>
<template>
	<WinThemeProvider :theme="look.Theme" :kit="look.Kit" :tailwind="look.Tailwind">
		<WinNativeFrame title="UI Designer">
			<section class="project-error" role="alert" aria-label="Could not open the project">
				<WinLayoutView :document="document" />
			</section>
		</WinNativeFrame>
	</WinThemeProvider>
</template>
<style scoped>
.project-error { height: 100%; min-height: 320px; color: var(--kit-ink, var(--ink, CanvasText)); background: var(--kit-panel, var(--face, Canvas)); }
.project-error :deep([data-name="Details"]) { overflow: auto; user-select: text; overflow-wrap: anywhere; }
.project-error :deep([data-name="Choose"] .win-button) { background: var(--kit-field, var(--face, Canvas)); color: inherit; border-color: var(--kit-line, var(--shadow, GrayText)); }
</style>
