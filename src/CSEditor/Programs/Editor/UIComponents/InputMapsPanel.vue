<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { computed, defineComponent, onBeforeUnmount, reactive, ref, shallowRef, watch } from "vue";
import { PadAxes, PadButtons, type ActionDefinition } from "../../../../CSEngine/Core/Source/Engine/Input/InputActions";
import { InputMapsModel, type BindingRow, type InputDraft } from "../Source/InputMapsModel";
import PreferenceText from "./PreferenceText.vue";
import PreferenceButton from "./PreferenceButton.vue";
import PreferenceToggle from "./PreferenceToggle.vue";

export default defineComponent({
	name: "InputMapsPanel", inheritAttrs: false,
	ui: { name: "Input maps", category: "Editor", size: [900, 600] },
	components: { PreferenceText, PreferenceButton, PreferenceToggle },
	props: { value: { type: String, default: "[]", ui: "Input documents" }, ready: { type: Boolean, default: false }, errors: { type: String, default: "" } },
	emits: ["change", "message"],
	setup(props, { emit }) {
		const model = shallowRef(reactive(new InputMapsModel([])));
		const filter = ref(""); const eventFilter = ref("");
		const message = ref("");
		let recording: { action: ActionDefinition; row: BindingRow; } | null = null;
		let frame = 0;
		const keys = new WeakMap<object, string>(); let nextKey = 0;
		const key = (value: object): string => { let id = keys.get(value); if (!id) { id = String(++nextKey); keys.set(value, id); } return id; };
		const cancel = (): void => { recording = null; if (frame) cancelAnimationFrame(frame); frame = 0; };
		watch(() => props.value, (text) => { if (JSON.stringify(model.value.Files) === text) return; cancel(); model.value = reactive(new InputMapsModel(JSON.parse(text) as InputDraft[])); }, { immediate: true });
		const notify = (): void => emit("change", JSON.stringify(model.value.Files));
		const edit = (change: () => void): void => { model.value.Change(change); notify(); };
		const act = (change: () => void): void => { cancel(); change(); notify(); };
		const match = (text: string, query: string): boolean => text.toLowerCase().includes(query.trim().toLowerCase());
		const visible = computed(() => model.value.Files.map((file) => ({ file, maps: file.Value.ActionMaps.map((map) => ({ map, actions: map.Actions.filter((action) =>
			(match(`${file.Path} ${map.Name}`, filter.value) || match(`${action.Name} ${action.Label} ${action.Category}`, filter.value))
			&& match(model.value.Rows(action.Default).map((row) => row.Code).join(" "), eventFilter.value),
		) })).filter(({ map, actions }) => actions.length > 0 || (!eventFilter.value && match(`${file.Path} ${map.Name}`, filter.value))) })).filter(({ maps }) => maps.length > 0));
		const say = (text: string): void => { message.value = text; emit("message", text); };
		const capture = (code: string): void => {
			if (!recording) return;
			model.value.SetBinding(recording.action, recording.row, code); cancel(); notify(); say(`Recorded ${code}.`);
		};
		const pressedPads = (): string[] => {
			const codes: string[] = [];
			for (const pad of navigator.getGamepads?.() ?? []) if (pad) {
				pad.buttons.forEach((button, i) => { if (button.pressed && PadButtons[i]) codes.push(PadButtons[i]!); });
				pad.axes.slice(0, 4).forEach((value, i) => { if (Math.abs(value) > 0.6) codes.push(PadAxes[i * 2 + (value > 0 ? 1 : 0)]!); });
			}
			return codes;
		};
		const record = (action: ActionDefinition, row: BindingRow): void => {
			cancel(); recording = { action, row }; say(`Press a key, mouse or gamepad button for ${action.Name}. Escape cancels.`);
			const held = new Set(pressedPads());
			const poll = (): void => {
				if (!recording) return;
				const pressed = pressedPads();
				for (const code of [...held]) if (!pressed.includes(code)) held.delete(code);
				const code = pressed.find((value) => !held.has(value));
				if (code) capture(code); else frame = requestAnimationFrame(poll);
			};
			frame = requestAnimationFrame(poll);
		};
		const controller = new AbortController();
		window.addEventListener("keydown", (event) => {
			if (!recording) return;
			event.preventDefault(); event.stopImmediatePropagation();
			if (event.code === "Escape") { cancel(); say("Recording cancelled."); } else capture(event.code);
		}, { capture: true, signal: controller.signal });
		window.addEventListener("pointerdown", (event) => { if (recording) { event.preventDefault(); event.stopImmediatePropagation(); capture(`Mouse${event.button}`); } }, { capture: true, signal: controller.signal });
		window.addEventListener("blur", () => { if (recording) { cancel(); say("Recording cancelled."); } }, { signal: controller.signal });
		onBeforeUnmount(() => { cancel(); controller.abort(); });
		return { model, filter, eventFilter, visible, message, key, notify, edit, act, record };
	},
});
</script>

<template>
	<div class="input-maps-panel" :aria-busy="!ready" @contextmenu.prevent>
		<div class="input-maps-panel__filters">
			<PreferenceText :value="filter" label="Filter actions" placeholder="Filter maps and actions…" @change="filter = $event" />
			<PreferenceText :value="eventFilter" label="Filter bindings" placeholder="Filter by button…" @change="eventFilter = $event" />
			<PreferenceButton label="Undo" :enabled="model.CanUndo" @click="act(() => model.Undo())" />
			<PreferenceButton label="Redo" :enabled="model.CanRedo" @click="act(() => model.Redo())" />
		</div>
		<p v-if="!ready" role="status">Loading input maps…</p>
		<p v-if="errors" role="alert">{{ errors }}</p>
		<div v-if="ready" class="input-maps-panel__list">
			<p v-if="!model.Files.length">No input files are registered in this project.</p>
			<p v-else-if="!visible.length">No maps or actions match your filters.</p>
			<section v-for="file in model.Files" :key="file.Path" class="input-maps-panel__file" :aria-label="file.Path">
				<div class="input-maps-panel__file-bar">
					<strong>{{ file.Path }}</strong><PreferenceButton label="Add map" @click="act(() => model.AddMap(file))" />
				</div>
				<label class="input-maps-panel__name">Input name<PreferenceText :value="file.Value.Name" label="Input name" @change="edit(() => file.Value.Name = $event)" /></label>
				<template v-for="group in visible.find((entry) => entry.file === file)?.maps ?? []" :key="key(group.map)">
					<details open class="input-maps-panel__map" :data-map="group.map.Name">
						<summary>{{ group.map.Name || 'Unnamed map' }} <span v-if="file.Value.DefaultMap === group.map.Name">(default)</span></summary>
						<div class="input-maps-panel__map-bar">
							<label>Map name<PreferenceText :value="group.map.Name" label="Map name" @change="act(() => model.RenameMap(file, group.map, $event))" /></label>
							<PreferenceToggle label="Default map" :checked="file.Value.DefaultMap === group.map.Name" @change="edit(() => file.Value.DefaultMap = group.map.Name)" />
							<PreferenceButton label="Add action" @click="act(() => model.AddAction(group.map))" />
							<PreferenceButton label="Remove map" :enabled="file.Value.ActionMaps.length > 1" @click="act(() => model.RemoveMap(file, group.map))" />
						</div>
						<p v-if="!group.map.Actions.length">No actions in this map. Use Add action.</p>
						<details v-for="action in group.actions" :key="key(action)" open class="input-maps-panel__action" :data-action="action.Name">
							<summary>{{ action.Label || action.Name || 'Unnamed action' }}</summary>
							<div class="input-maps-panel__action-fields">
								<label>Name<PreferenceText :value="action.Name" label="Action name" @change="edit(() => action.Name = $event)" /></label>
								<label>Label<PreferenceText :value="action.Label" label="Action label" @change="edit(() => action.Label = $event)" /></label>
								<label>Category<PreferenceText :value="action.Category" label="Action category" @change="edit(() => action.Category = $event)" /></label>
							</div>
							<div v-for="row in model.Rows(action.Default)" :key="`${row.Kind}-${row.Index}`" class="input-maps-panel__binding">
								<span>{{ row.Code.startsWith('Pad:') || row.Kind === 'Gamepad' ? 'Gamepad' : 'Key / mouse' }}</span>
								<PreferenceText :value="row.Code" :label="`Binding ${action.Name} ${row.Kind} ${row.Index + 1}`" placeholder="KeyW, Mouse0, Pad:A…" @change="act(() => model.SetBinding(action, row, $event))" />
								<PreferenceButton label="Record" :aria-label="`Record ${action.Name} ${row.Kind} ${row.Index + 1}`" @click="record(action, row)" />
								<PreferenceButton label="Remove" :aria-label="`Remove binding ${action.Name} ${row.Kind} ${row.Index + 1}`" @click="act(() => model.RemoveBinding(action, row))" />
							</div>
							<div class="input-maps-panel__action-bar">
								<PreferenceButton label="Add binding" @click="act(() => { model.AddBinding(action); })" />
								<PreferenceButton label="Remove action" @click="act(() => model.RemoveAction(group.map, action))" />
								<label>Touch<PreferenceText :value="action.Touch ?? ''" label="Touch control" placeholder="Automatic" @change="edit(() => { if ($event) action.Touch = $event as NonNullable<typeof action.Touch>; else delete action.Touch; })" /></label>
							</div>
						</details>
					</details>
				</template>
			</section>
		</div>
		<div class="input-maps-panel__status" role="status">{{ message || 'Changes apply when saved. Record accepts keyboard, mouse and gamepad input.' }}</div>
	</div>
</template>

<style>
.input-maps-panel { height: 100%; min-height: 0; display: flex; flex-direction: column; gap: 8px; }
.input-maps-panel__filters { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(120px, 1fr) auto auto; gap: 8px; }
.input-maps-panel__list { flex: 1; min-height: 0; overflow: auto; padding-right: 8px; }
.input-maps-panel__file { margin-bottom: 24px; }
.input-maps-panel :is(label, .input-maps-panel__name) { display: flex; align-items: center; gap: 8px; min-width: 0; }
.input-maps-panel__name { margin: 8px 0 16px; }
.input-maps-panel__name input { max-width: 360px; }
.input-maps-panel__file-bar, .input-maps-panel__action-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.input-maps-panel__file-bar strong { flex: 1; overflow-wrap: anywhere; }
.input-maps-panel details { border-bottom: 1px solid var(--kit-line, var(--bb-line, var(--shadow))); padding-bottom: 8px; margin-bottom: 8px; }
.input-maps-panel summary { padding: 8px; cursor: pointer; background: var(--bb-bar, var(--kit-surface, var(--face))); font-weight: 600; }
.input-maps-panel__map-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px; }
.input-maps-panel__map-bar > label { flex: 1; min-width: 240px; white-space: nowrap; }
.input-maps-panel__action { margin: 8px 8px 8px 24px; }
.input-maps-panel__action-fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin: 8px; }
.input-maps-panel__action-fields label { flex-direction: column; align-items: stretch; }
.input-maps-panel__binding { display: grid; grid-template-columns: 120px minmax(120px, 1fr) auto auto; gap: 8px; align-items: center; margin: 8px 8px 8px 24px; }
.input-maps-panel__action-bar { margin: 8px; }
.input-maps-panel__action-bar label { margin-left: auto; }
.input-maps-panel__status { min-height: 24px; }
.input-maps-panel p { margin: 8px; }
</style>
