<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

interface IContentModel {
	Path: string;
	Modified: number;
	Size: number;
}

defineProps<{ ResetLabel: string }>();
const emit = defineEmits<{ close: []; choose: [path: string] }>();
const dialog = ref<HTMLDialogElement>();
const models = ref<IContentModel[]>([]);
const status = ref("Loading models…");
const sort = ref("name");
const query = ref("");
const after = ref("");
const before = ref("");
const minimum = ref<number | "">("");
const maximum = ref<number | "">("");
const request = new AbortController();

const visible = computed(() => {
	const name = query.value.trim().toLowerCase();
	const start = after.value ? Date.parse(after.value) : -Infinity;
	const end = before.value ? Date.parse(before.value) + 86_400_000 : Infinity;
	return models.value.filter(({ Path, Modified, Size }) => Path.toLowerCase().includes(name)
		&& Modified >= start && Modified < end
		&& (minimum.value === "" || Size >= minimum.value)
		&& (maximum.value === "" || Size <= maximum.value)
	).sort((a, b) => {
		const difference = sort.value === "date" ? b.Modified - a.Modified
			: sort.value === "size" ? a.Size - b.Size : 0;
		return difference || a.Path.split("/").at(-1)!.localeCompare(b.Path.split("/").at(-1)!)
			|| a.Path.localeCompare(b.Path);
	});
});

onMounted(async () => {
	if (typeof dialog.value?.showModal === "function") dialog.value.showModal();
	else if (dialog.value) dialog.value.open = true;
	try {
		const response = await fetch("/cse-content-models.json", { signal: request.signal, cache: "no-store" });
		if (!response.ok) throw new Error("Could not read Content.");
		models.value = await response.json() as IContentModel[];
		status.value = "";
	} catch {
		if (!request.signal.aborted) status.value = "Could not load models from Content.";
	}
});
onBeforeUnmount(() => request.abort());
</script>

<template>
	<dialog ref="dialog" class="editor-model-dialog" aria-label="Choose model"
		@cancel.prevent="emit('close')" @contextmenu.stop>
		<header>
			<strong>Choose model</strong>
			<button type="button" class="win-button" @click="emit('close')">Close</button>
		</header>
		<div class="editor-model-dialog__filters">
			<label>Model name <input v-model="query" type="search" class="win-textbox"></label>
			<label>Sort by <select v-model="sort" class="win-textbox">
				<option value="name">Name</option>
				<option value="date">Date modified (newest first)</option>
				<option value="size">File size (smallest first)</option>
			</select></label>
		</div>
		<details>
			<summary>Advanced search</summary>
			<div class="editor-model-dialog__filters">
				<label>Modified after <input v-model="after" type="date" class="win-textbox"></label>
				<label>Modified before <input v-model="before" type="date" class="win-textbox"></label>
				<label>Minimum size (bytes) <input v-model.number="minimum" type="number" min="0" class="win-textbox"></label>
				<label>Maximum size (bytes) <input v-model.number="maximum" type="number" min="0" class="win-textbox"></label>
			</div>
		</details>
		<p v-if="status || !visible.length" role="status">{{ status || "No matching models." }}</p>
		<ul v-else>
			<li v-for="model in visible" :key="model.Path">
				<button type="button" class="win-button" @click="emit('choose', model.Path)">{{ model.Path }}</button>
				<span>{{ new Date(model.Modified).toISOString().slice(0, 10) }} · {{ model.Size }} B</span>
			</li>
		</ul>
		<button type="button" class="win-button" @click="emit('choose', '')">{{ ResetLabel }}</button>
	</dialog>
</template>

<style>
.editor-model-dialog {
	box-sizing: border-box;
	width: min(680px, calc(100vw - 32px));
	max-height: calc(100vh - 32px);
	padding: 16px;
	border: 1px solid var(--kit-border, var(--shadow));
	background: var(--kit-panel, var(--face));
	color: inherit;
}
.editor-model-dialog::backdrop { background: rgb(0 0 0 / 45%); }
.editor-model-dialog header { display: flex; align-items: center; justify-content: space-between; }
.editor-model-dialog__filters { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
.editor-model-dialog__filters label { display: grid; gap: 4px; }
.editor-model-dialog ul { list-style: none; padding: 0; max-height: 42vh; overflow: auto; }
.editor-model-dialog li { display: flex; gap: 8px; align-items: center; margin-block: 4px; flex-wrap: wrap; }
.editor-model-dialog li button { max-width: 100%; overflow-wrap: anywhere; white-space: normal; }
</style>
