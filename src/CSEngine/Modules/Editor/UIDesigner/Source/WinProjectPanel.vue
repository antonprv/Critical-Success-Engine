<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, ref } from "vue";
import { DefaultToolTheme, ThemeLabel } from "@cse/ui";
import type { UiManifestEntry } from "@cse/ui";
import type { DesignerController } from "./DesignerController";
import type { ProjectSession } from "./Project";

const props = defineProps<{ session: ProjectSession; designer: DesignerController; browseOnly?: boolean; }>();
const emit = defineEmits<{ message: [text: string]; "use-theme": []; }>();

/** The theme the game draws its documents in: the project's, or the engine's. */
const projectTheme = computed(() => (props.session.State.Theme ? ThemeLabel(props.session.State.Theme) : `the engine's (${ThemeLabel(DefaultToolTheme)})`));

const newId = ref("");
const folderName = ref("");
const problem = ref("");
const openFolders = ref(new Set<string>());

interface DocRow { Key: string; Label: string; Depth: number; Folder: boolean; Path: string; }

function ParentOf(path: string): string {
	const parts = path.split("/");
	return parts.length <= 1 ? "" : parts.slice(0, -1).join("/");
}

/** Documents and the folders that hold them, as indented rows. A folder from the project stays even when it is empty. */
const rows = computed(() => {
	const folders = new Set(props.session.State.Folders ?? []);
	const byParent = new Map<string, DocRow[]>();
	const add = (parent: string, row: DocRow): void => {
		const list = byParent.get(parent) ?? [];
		list.push(row);
		byParent.set(parent, list);
	};
	for (const document of props.session.State.Documents) addFolder(folders, document);
	for (const folder of [...folders].sort()) add(ParentOf(folder), { Key: `folder:${folder}`, Label: folder.split("/").at(-1)!, Depth: folder.split("/").length - 1, Folder: true, Path: folder });
	for (const document of props.session.State.Documents) {
		const path = (document.Path ?? `${document.Id}.ui.json`).replace(/\\/g, "/");
		const parent = ParentOf(path);
		add(parent, { Key: document.Id, Label: document.Id, Depth: parent === "" ? 0 : parent.split("/").length, Folder: false, Path: document.Id });
	}
	const out: DocRow[] = [];
	const walk = (parent: string): void => {
		const children = byParent.get(parent) ?? [];
		children.sort((a, b) => Number(b.Folder) - Number(a.Folder) || a.Label.localeCompare(b.Label));
		for (const row of children) {
			out.push(row);
			if (row.Folder && openFolders.value.has(row.Path)) walk(row.Path);
		}
	};
	walk("");
	return out;
});

function addFolder(folders: Set<string>, document: UiManifestEntry): void {
	const parts = (document.Path ?? "").replace(/\\/g, "/").split("/").slice(0, -1);
	let path = "";
	for (const part of parts) {
		path = path === "" ? part : `${path}/${part}`;
		folders.add(path);
	}
}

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

function DragDocument(event: DragEvent, id: string): void {
	event.dataTransfer?.setData("text/ui-document", id);
}

async function DropOnFolder(event: DragEvent, folder: string): Promise<void> {
	const id = event.dataTransfer ? event.dataTransfer.getData("text/ui-document") : "";
	if (id === "") return;
	const result = await props.session.MoveDocument(id, folder);
	if (result.startsWith("Moved ")) Toggle(folder);
	emit("message", result);
}
</script>

<template>
	<fieldset class="win-groupbox win-designer__project">
		<legend class="win-groupbox__title">Project: {{ session.State.Name }}</legend>
		<div class="win-docs" role="tree" aria-label="Documents">
			<button
				v-for="row in rows"
				:key="row.Key"
				type="button"
				class="win-docs__row"
				:class="{ 'win-designer__document': !row.Folder, 'win-designer__document--current': !row.Folder && row.Path === session.State.Current, 'win-docs__folder': row.Folder }"
				role="treeitem"
				:style="{ paddingLeft: `${4 + row.Depth * 12}px` }"
				:draggable="!browseOnly && !row.Folder"
				@click="row.Folder ? Toggle(row.Path) : Open(row.Path)"
				@dragstart="DragDocument($event, row.Path)"
				@dragover="row.Folder ? $event.preventDefault() : undefined"
				@drop="row.Folder ? DropOnFolder($event, row.Path) : undefined"
			>{{ row.Folder ? (openFolders.has(row.Path) ? "▾ " : "▸ ") : "" }}{{ row.Label }}</button>
		</div>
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
.win-docs__row { display: block; flex-shrink: 0; width: 100%; height: 20px; padding: 0 4px; border: 0; border-radius: 2px; background: transparent; color: inherit; font: inherit; font-size: 12px; line-height: 20px; text-align: left; white-space: nowrap; cursor: pointer; }
.win-docs__row:hover { background: color-mix(in srgb, var(--d-selected, #378ef0) 18%, transparent); }
.win-docs__folder { font-weight: 600; }
.win-designer__document--current { background: var(--d-selected, #378ef0); color: var(--d-selected-ink, #fff); }
.win-designer__new-document, .win-designer__new-folder { display: flex; flex-wrap: wrap; gap: 4px; }
.win-designer__new-document input, .win-designer__new-folder input { flex: 1 1 120px; min-width: 0; }
.win-designer__project-problem { color: #b00020; overflow-wrap: anywhere; }
</style>
