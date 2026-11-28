<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, ref } from "vue";
import { DefaultToolTheme, ThemeLabel } from "@cse/ui";
import WinFileTree from "./WinFileTree.vue";
import { BuildFileTree } from "./FileTree";
import type { CSDesignerController } from "./DesignerController";
import type { CSProjectSession } from "./Project";

const props = defineProps<{ session: CSProjectSession; designer: CSDesignerController; browseOnly?: boolean; }>();
const emit = defineEmits<{ message: [text: string]; "use-theme": []; }>();

/** The theme the game draws its documents in: the project's, or the engine's. */
const projectTheme = computed(() => (props.session.State.Theme ? ThemeLabel(props.session.State.Theme) : `the engine's (${ThemeLabel(DefaultToolTheme)})`));

const newId = ref("");
const folderName = ref("");
const problem = ref("");
const openFolders = ref(new Set<string>());

const files = computed(() => BuildFileTree(
	props.session.State.Documents.map((document) => ({
		Path: document.Path ?? `${document.Id}.ui.json`, Id: document.Id, Label: document.Id,
	})),
	props.session.State.Folders,
));

async function Open(id: string): Promise<void> {
	emit("message", (await props.session.OpenDocument(id, props.designer)) ?? `Opened ${id}`);
}

async function Add(): Promise<void> {
	const result = await props.session.NewDocument(newId.value.trim(), props.designer);
	const saved = result.startsWith("Saved ");
	problem.value = saved ? "" : result;
	if (saved) newId.value = "";
	emit("message", result);
}

function Toggle(path: string): void {
	const next = new Set(openFolders.value);
	if (next.has(path)) next.delete(path);
	else next.add(path);
	openFolders.value = next;
}

async function AddFolder(): Promise<void> {
	const name = folderName.value.trim();
	if (name === "") return;
	const result = await props.session.MakeFolder(name);
	problem.value = result.startsWith("Created ") ? "" : result;
	if (result.startsWith("Created ")) {
		folderName.value = "";
		const next = new Set(openFolders.value);
		next.add(name);
		openFolders.value = next;
	}
	emit("message", result);
}

async function DropOnFolder(event: DragEvent, folder: string): Promise<void> {
	const id = event.dataTransfer ? event.dataTransfer.getData("text/ui-document") : "";
	if (id === "") return;
	const result = await props.session.MoveDocument(id, folder);
	if (result.startsWith("Moved ")) openFolders.value.add(folder);
	emit("message", result);
}
</script>

<template>
	<fieldset class="win-groupbox win-designer__project">
		<legend class="win-groupbox__title">Project: {{ session.State.Name }}</legend>
		<nav class="win-docs" aria-label="Documents">
			<WinFileTree :nodes="files" :expanded="(path) => openFolders.has(path)" :selected="session.State.Current"
				file-class="win-designer__document" selected-class="win-designer__document--current"
				folder-class="win-docs__folder" :movable="!browseOnly"
				@toggle="Toggle" @open="Open" @move="DropOnFolder" />
		</nav>
		<div v-if="!browseOnly" class="win-designer__new-document">
			<input v-model="newId" class="win-textbox" placeholder="New document Id" aria-label="New document Id" @keydown.enter="Add">
			<button type="button" class="win-button win-designer__add-document" @click="Add">Add</button>
		</div>
		<div v-if="!browseOnly" class="win-designer__new-folder">
			<input v-model="folderName" class="win-textbox" placeholder="New folder" aria-label="New folder" @keydown.enter="AddFolder">
			<button type="button" class="win-button win-designer__add-folder" @click="AddFolder">Folder</button>
		</div>
		<div v-if="problem" class="win-designer__project-problem">{{ problem }}</div>
		<div v-if="!browseOnly" class="win-designer__project-theme">Theme in the game: {{ projectTheme }}</div>
		<button v-if="!browseOnly" type="button" class="win-button win-designer__use-theme" @click="emit('use-theme')">Apply theme</button>
	</fieldset>
</template>

<style scoped>
.win-designer__project { display: flex; flex-direction: column; gap: 4px; min-height: 0; overflow: auto; }
.win-designer__project > :not(.win-docs) { flex-shrink: 0; }
.win-designer__project-theme { overflow-wrap: anywhere; }
.win-docs { display: flex; flex-direction: column; min-height: 0; overflow: auto; }
.win-designer__new-document, .win-designer__new-folder { display: flex; flex-wrap: wrap; gap: 4px; }
.win-designer__new-document input, .win-designer__new-folder input { flex: 1 1 120px; min-width: 0; }
.win-designer__project-problem { color: #b00020; overflow-wrap: anywhere; }
</style>
