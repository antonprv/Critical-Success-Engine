<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { DefaultToolThemeIndex, RememberedTheme, ToolThemes, WinNativeFrame, WinSelectList, WinThemeProvider } from "@cse/ui";
import type { IKnownProjects } from "./Project";

const props = defineProps<{ projects: IKnownProjects; open: (file: string) => void; }>();

const rows = ref<Awaited<ReturnType<IKnownProjects["List"]>>>([]);
const loaded = ref(false);
const failed = ref(false);
const theme = RememberedTheme("UIDesigner") ?? ToolThemes[DefaultToolThemeIndex]!;
const items = computed(() => rows.value.map((project) => ({ Id: project.File, Label: `${project.Name} (${project.Genre}) - ${project.File}${project.Exists ? "" : " [missing]"}`, Disabled: !project.Exists })));
onMounted(async () => {
	try {
		rows.value = await props.projects.List();
	} catch {
		failed.value = true;
	} finally {
		loaded.value = true;
	}
});
</script>

<template>
	<WinThemeProvider :kit="theme.Kit" :theme="theme.Theme" :tailwind="theme.Tailwind" class="win-designer-chooser">
	<WinNativeFrame title="UI Designer">
	<div class="win-designer-chooser__center">
		<div class="win-window win-designer-chooser__window" role="dialog" aria-labelledby="project-chooser-title">
			<div class="win-window__titlebar"><span id="project-chooser-title" class="win-window__title">Open project</span></div>
			<div class="win-window__body win-designer-chooser__body">
				<WinSelectList :items="items" label="Projects" item-class="win-designer__project-choice" @select="open" />
				<p v-if="!loaded" role="status">Loading projects...</p>
				<p v-else-if="failed" role="alert">Could not load projects. Open Project Manager and try again.</p>
				<p v-else-if="rows.length === 0">No projects yet. Create one in Project Manager.</p>
			</div>
		</div>
	</div>
	</WinNativeFrame>
	</WinThemeProvider>
</template>

<style scoped>
.win-designer-chooser { height: 100%; }
.win-designer-chooser__center { height: 100%; display: grid; place-items: center; padding: 24px; box-sizing: border-box; }
.win-designer-chooser__window { width: min(640px, 100%); max-height: 100%; display: flex; flex-direction: column; }
.win-designer-chooser__body { padding: 16px; overflow: auto; display: flex; flex-direction: column; gap: 16px; }
.win-designer-chooser__body p { margin: 0; }
</style>
