<script lang="ts">
import { computed, defineComponent, onMounted, ref, shallowRef, watch } from "vue";
import type { FProjectModuleOptions } from "../Source/ProjectModuleSelectionHost";
import PreferenceToggle from "./PreferenceToggle.vue";

export default defineComponent({
	name: "ModuleSelectionPanel",
	ui: { name: "Module selection", category: "Editor", size: [640, 480] },
	components: { PreferenceToggle },
	emits: ["saved", "dirty", "busy"],
	setup(_props, { emit }) {
		const options = shallowRef<FProjectModuleOptions>();
		const model = computed(() => options.value?.Selection);
		const selected = ref<string[]>([]);
		const busy = ref(true);
		const status = ref("Loading modules…");
		const dirty = computed(() => model.value?.Choices.some(({ Name, Direct, Required }) =>
			!Required && Direct !== selected.value.includes(Name)) ?? false);
		watch(() => dirty.value && !busy.value, (value) => emit("dirty", value));
		watch(busy, (value) => emit("busy", value));
		function discard(): void {
			selected.value = model.value?.Choices.filter(({ Direct, Required }) => Direct && !Required).map(({ Name }) => Name) ?? [];
			status.value = "";
		}
		async function load(module?: string): Promise<void> {
			const query = module === undefined ? "" : `?module=${encodeURIComponent(module)}`;
			const response = await fetch(`/cse-module-selection${query}`);
			const result = await response.json() as FProjectModuleOptions | { Error: string };
			if ("Error" in result) { status.value = result.Error; return; }
			if (!response.ok) throw new Error();
			options.value = result;
			discard();
			status.value = result.Message ?? "";
		}
		async function selectModule(module?: string): Promise<void> {
			busy.value = true;
			status.value = "Loading modules…";
			try { await load(module); }
			catch { status.value = "Could not load project modules."; }
			finally { busy.value = false; }
		}
		onMounted(() => selectModule());
		function toggle(name: string, on: boolean): void {
			selected.value = on ? [...selected.value, name] : selected.value.filter((item) => item !== name);
		}
		async function save(): Promise<void> {
			const current = model.value;
			const module = options.value?.Active;
			if (!current || !module || !dirty.value || busy.value) return;
			busy.value = true;
			status.value = "Saving module rules…";
			try {
				const response = await fetch("/cse-module-selection", {
					method: "POST", headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ Module: module, Path: current.Path, Expected: current.Expected, Selected: selected.value }),
				});
				const result = await response.json() as { Error?: string };
				if (!response.ok) { status.value = result.Error ?? "Could not save module rules."; return; }
				emit("saved");
				options.value = { Modules: options.value!.Modules, Active: module };
				await load(module);
				if (model.value) status.value = "Module rules saved. Rebuild the game to apply them.";
			} catch {
				status.value = model.value ? "Could not save module rules." : "Rules saved. Reopen the module list to refresh it.";
			} finally { busy.value = false; }
		}
		return { options, model, selected, busy, dirty, status, toggle, save, discard, selectModule };
	},
});
</script>

<template>
	<section class="editor-module-selection" aria-label="Runtime modules" :aria-busy="busy">
		<label v-if="options && options.Modules.length > 1" class="editor-module-selection__row">
			<span>Project module</span>
			<select class="win-textbox" :value="options.Active" :disabled="busy || dirty"
				@change="selectModule(($event.target as HTMLSelectElement).value)">
				<option v-for="module in options.Modules" :key="module" :value="module">{{ module }}</option>
			</select>
		</label>
		<p v-if="model">Game Dev · {{ model.Path }}</p>
		<div v-if="model" class="editor-module-selection__list">
			<div v-for="choice in model.Choices" :key="choice.Name" class="editor-module-selection__row">
				<PreferenceToggle :checked="choice.Required || selected.includes(choice.Name)" :label="choice.Name"
					:disabled="busy || choice.Required" @change="toggle(choice.Name, $event)" />
				<span v-if="choice.Required">Required by the project</span>
			</div>
		</div>
		<div v-if="model" class="editor-module-selection__actions">
			<button type="button" class="win-button win-button--default"
				:disabled="busy || !dirty" @click="save">Save modules</button>
			<button v-if="options && options.Modules.length > 1" type="button" class="win-button"
				:disabled="busy || !dirty" @click="discard">Discard changes</button>
		</div>
		<p role="status">{{ status }}</p>
	</section>
</template>

<style>
.editor-module-selection { display: flex; flex-direction: column; gap: 8px; height: 100%; padding: 16px; box-sizing: border-box; align-items: flex-start; }
.editor-module-selection p { margin: 0; }
.editor-module-selection__list { width: 100%; min-height: 0; overflow: auto; }
.editor-module-selection__row { display: flex; align-items: center; gap: 16px; min-height: 32px; }
.editor-module-selection label.editor-module-selection__row > span { white-space: nowrap; }
.editor-module-selection__actions { display: flex; gap: 8px; }
</style>
