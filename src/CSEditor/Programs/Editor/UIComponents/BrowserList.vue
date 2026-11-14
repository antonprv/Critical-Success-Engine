<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, ref } from "vue";

const SourceKinds = [
	["folder", "Folder"],
	["contract", "Contract"],
	["csharp-script", "C# script"],
	["csharp-component", "C# component"],
	["ts-script", "TS script"],
	["ts-component", "TS component"],
	["js-script", "JS script"],
	["js-component", "JS component"],
	["cstables", "CSTables"],
	["data-asset", "Data asset"],
];

const ContentKinds = [
	["folder", "Folder"],
	["ui-document", "UI document"],
	["data-asset", "Data asset"],
	["cstables", "CSTables"],
	["animation", "Animation"],
	["world", "World"],
	["audio", "Audio"],
	["vfx", "VFX"],
	["settings", "Settings"],
];

/** Content lists assets. Source lists scripts. New writes a template. Import does not convert a file. */
const BrowserList = defineComponent({
	name: "BrowserList",
	inheritAttrs: false,
	ui: { name: "Browser list", category: "Editor", size: [320, 180] },
	props: {
		mode: { type: String, default: "content", ui: "Mode" },
		content: { type: String, default: "[]", ui: "Content" },
		source: { type: String, default: "[]", ui: "Source" },
		colors: { type: String, default: "[]", ui: "Colors" },
	},
	emits: ["open", "create", "import", "color", "reset"],
	setup(props, { emit }) {
		const name = ref("Item");
		const kind = ref("folder");
		const selected = ref("");
		return () => {
			const paths = JSON.parse(props.mode === "source" ? props.source : props.content) as string[];
			const colors = JSON.parse(props.colors) as { Path: string; Color: string; }[];
			const kinds = props.mode === "source" ? SourceKinds : ContentKinds;
			const chosen = kinds.some((entry) => entry[0] === kind.value) ? kind.value : "folder";
			return h("div", {
				class: "editor-browser",
				"data-browser-list": "true",
				onContextmenu: (event: Event) => event.preventDefault(),
			}, [
				h("label", { class: "editor-browser__action" }, [
					"Name",
					h("input", {
						"aria-label": "Name",
						value: name.value,
						onInput: (event: Event) => { name.value = (event.target as HTMLInputElement).value; },
					}),
				]),
				h("label", { class: "editor-browser__action" }, [
					"New",
					h("select", {
						"aria-label": "New",
						value: chosen,
						onChange: (event: Event) => { kind.value = (event.target as HTMLSelectElement).value; },
					}, kinds.map((entry) => h("option", { value: entry[0] }, entry[1]))),
				]),
				h("button", {
					type: "button",
					class: "editor-browser__command",
					onClick: () => emit("create", JSON.stringify({ Kind: chosen, Name: name.value })),
				}, "New"),
				h("button", {
					type: "button",
					class: "editor-browser__command",
					onClick: () => emit("import", name.value),
				}, "Import"),
				h("button", {
					type: "button",
					class: "editor-browser__command",
					onClick: () => emit("color", JSON.stringify({ Path: selected.value, Color: "#C4A35A" })),
				}, "Set color"),
				h("button", {
					type: "button",
					class: "editor-browser__command",
					onClick: () => emit("reset", selected.value),
				}, "Reset color"),
				...paths.map((path) => h("button", {
					type: "button",
					class: "editor-browser__path",
					draggable: true,
					style: { boxShadow: colors.find((entry) => entry.Path === path && entry.Color)?.Color ? `inset 4px 0 0 ${colors.find((entry) => entry.Path === path)?.Color}` : "" },
					onClick: () => { selected.value = path; },
					onDragstart: (event: DragEvent) => event.dataTransfer?.setData("text/plain", path),
					onDblclick: () => emit("open", path),
				}, path)),
			]);
		};
	},
});

export default BrowserList;
</script>

<style>
.editor-browser { display: flex; flex-direction: column; align-items: stretch; gap: 8px; padding: 8px 8px 36px; }
.editor-browser__action { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.editor-browser__action input, .editor-browser__action select { width: 160px; color: inherit; background: transparent; border: 1px solid currentColor; }
.editor-browser__command, .editor-browser__path { appearance: none; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: default; padding: 2px 8px; }
</style>
