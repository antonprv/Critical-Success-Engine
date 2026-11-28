<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, onBeforeUnmount, ref, watch } from "vue";
import { HotkeyOf } from "@cse/ui";
import { EditorCommands, PhysicalCode, ReadKeymap, type FKeyBinding } from "../Source/EditorKeymap";

/** Primary and spare editor shortcuts. The spare starts empty. Keys are the physical English names. */
export default defineComponent({
	name: "KeymapPanel", inheritAttrs: false,
	ui: { name: "Keymap", category: "Editor", size: [480, 360] },
	props: { value: { type: String, default: "{}", ui: "Keymap" } },
	emits: ["change"],
	setup(props, { emit }) {
		const rows = ref<Record<string, FKeyBinding>>(ReadKeymap(props.value));
		const armed = ref("");
		watch(() => props.value, (text) => {
			if (text === JSON.stringify(rows.value)) return;
			rows.value = ReadKeymap(text);
		});
		const publish = (): void => emit("change", JSON.stringify(rows.value));
		const controller = new AbortController();
		window.addEventListener("keydown", (event) => {
			if (!armed.value) return;
			event.preventDefault();
			event.stopPropagation();
			const [id, slot] = armed.value.split(":");
			if (!id || (slot !== "Primary" && slot !== "Secondary")) { armed.value = ""; return; }
			if (event.code === "Escape") { armed.value = ""; return; }
			const next = { ...rows.value[id]! };
			next[slot] = event.code === "Backspace" ? "" : HotkeyOf({ key: event.key, code: PhysicalCode(event), ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey, metaKey: event.metaKey });
			rows.value = { ...rows.value, [id]: next };
			armed.value = "";
			publish();
		}, { capture: true, signal: controller.signal });
		onBeforeUnmount(() => controller.abort());
		return { commands: EditorCommands, rows, armed, arm: (id: string, slot: "Primary" | "Secondary") => { armed.value = `${id}:${slot}`; } };
	},
});
</script>

<template>
	<div class="editor-keymap">
		<p class="editor-keymap__hint">Click a binding, then press the key. Backspace clears it. Escape cancels. Names stay in English on every keyboard layout.</p>
		<div class="editor-keymap__head" aria-hidden="true"><span>Command</span><span>Primary</span><span>Spare</span></div>
		<div v-for="command in commands" :key="command.Id" class="editor-keymap__row">
			<span>{{ command.Label }}</span>
			<button type="button" class="win-button" :aria-label="`Primary ${command.Label}`" :aria-pressed="armed === `${command.Id}:Primary`" @click="arm(command.Id, 'Primary')">{{ armed === `${command.Id}:Primary` ? "Press a key" : (rows[command.Id]?.Primary || "None") }}</button>
			<button type="button" class="win-button" :aria-label="`Spare ${command.Label}`" :aria-pressed="armed === `${command.Id}:Secondary`" @click="arm(command.Id, 'Secondary')">{{ armed === `${command.Id}:Secondary` ? "Press a key" : (rows[command.Id]?.Secondary || "None") }}</button>
		</div>
	</div>
</template>

<style>
.editor-keymap { display: flex; flex-direction: column; gap: 4px; height: 100%; min-height: 0; overflow: auto; padding: 8px; box-sizing: border-box; }
.editor-keymap__hint { margin: 0 0 8px; }
.editor-keymap__head, .editor-keymap__row { display: grid; grid-template-columns: minmax(120px, 1fr) 140px 140px; gap: 8px; align-items: center; }
.editor-keymap__head { font-weight: 600; padding: 0 0 4px; }
.editor-keymap .win-button { min-width: 0; width: 100%; }
</style>
