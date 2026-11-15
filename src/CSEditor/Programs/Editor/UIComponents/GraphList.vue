<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, ref } from "vue";
import { UseSceneContextMenu } from "./SceneContextMenu";

/** Entity names in the graph. One click selects that entity. */
const GraphList = defineComponent({
	name: "GraphList",
	inheritAttrs: false,
	ui: { name: "Graph list", category: "Editor", size: [220, 320] },
	props: {
		names: { type: String, default: "[]", ui: "Names" },
		selected: { type: String, default: "", ui: "Selected" },
		canPaste: { type: Boolean, default: false },
		hierarchy: { type: String, default: "[]" },
	},
	emits: ["select", "drop", "delete", "create", "duplicate", "undo", "redo", "order", "copy", "cut", "paste", "sceneCommand", "reparent"],
	setup(props, { emit }) {
		const search = ref("");
		const dragging = ref(false);
		const entityDrag = "application/x-cse-entity";
		const move = (event: DragEvent, parent: string): boolean => {
			const name = event.dataTransfer?.getData(entityDrag);
			if (!name) return false;
			event.preventDefault();
			event.stopPropagation();
			dragging.value = false;
			emit("reparent", JSON.stringify({ Name: name, Parent: parent }));
			return true;
		};
		const context = UseSceneContextMenu((command) => emit("sceneCommand", command));
		return () => {
			const nodes = JSON.parse(props.hierarchy) as { Name: string; Parent?: string; }[];
			const flat: { Name: string; Depth: number; }[] = [];
			const visit = (parent: string | undefined, depth: number): void => {
				for (const node of nodes) {
					if (node.Parent !== parent) continue;
					flat.push({ Name: node.Name, Depth: depth });
					visit(node.Name, depth + 1);
				}
			};
			visit(undefined, 0);
			const rows = (nodes.length ? flat : (JSON.parse(props.names) as string[]).map((Name) => ({ Name, Depth: 0 })))
				.filter(({ Name }) => Name.toLowerCase().includes(search.value.toLowerCase()));
			const names = rows.map(({ Name }) => Name);
			return h("div", {
				class: "editor-graph",
				"data-graph-list": "true",
				onContextmenu: (event: MouseEvent) => context.Open(event, false, props.canPaste),
				onDragover: (event: DragEvent) => event.preventDefault(),
				onDrop: (event: DragEvent) => {
					if (move(event, "")) return;
					event.preventDefault();
					emit("drop", event.dataTransfer?.getData("text/plain") ?? "");
				},
				tabindex: 0,
				onKeydown: (event: KeyboardEvent) => {
					if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
						context.Open(event, Boolean(props.selected), props.canPaste, nodes.some((node) => node.Name === props.selected && node.Parent));
						return;
					}
					if (event.key === "Delete" || event.key === "Backspace") {
						event.preventDefault();
						emit("delete");
						return;
					}
					if (event.key === "Insert") {
						event.preventDefault();
						emit("create");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
						event.preventDefault();
						emit("duplicate");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
						event.preventDefault();
						emit(event.shiftKey ? "redo" : "undo");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
						event.preventDefault();
						emit("redo");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
						event.preventDefault();
						emit("order", event.key === "ArrowUp" ? "-1" : "1");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
						event.preventDefault();
						emit("copy");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "x") {
						event.preventDefault();
						emit("cut");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
						event.preventDefault();
						emit("paste");
						return;
					}
					if (!event.ctrlKey && !event.altKey && !event.metaKey && event.key.length === 1) {
						const letter = event.key.toLocaleLowerCase();
						const start = names.indexOf(props.selected);
						for (let offset = 1; offset <= names.length; offset++) {
							const name = names[(Math.max(0, start) + offset) % names.length];
							if (name?.toLocaleLowerCase().startsWith(letter) && name !== props.selected) {
								event.preventDefault();
								emit("select", name);
								return;
							}
						}
					}
					if (event.key !== "ArrowUp" && event.key !== "ArrowDown" && event.key !== "Home" && event.key !== "End") return;
					event.preventDefault();
					if (event.key === "Home" || event.key === "End") {
						const edge = event.key === "Home" ? names[0] : names[names.length - 1];
						if (edge && edge !== props.selected) emit("select", edge);
						return;
					}
					if (event.key === "ArrowUp" || event.key === "ArrowDown") {
						const index = names.indexOf(props.selected);
						const step = event.key === "ArrowDown" ? 1 : -1;
						const next = names[index + step] ?? (index < 0 ? names[0] : undefined);
						if (next) emit("select", next);
					}
				},
			}, [h("input", { type: "search", placeholder: "Search…", "aria-label": "Search entities", value: search.value, onKeydown: (event: KeyboardEvent) => event.stopPropagation(), onInput: (event: Event) => { search.value = (event.target as HTMLInputElement).value; } }), ...rows.map(({ Name: name, Depth: depth }) => h("button", {
				key: name,
				type: "button",
				draggable: true,
				"data-depth": depth,
				style: { paddingInlineStart: `${8 + depth * 16}px` },
				"aria-pressed": name === props.selected,
				class: ["editor-graph__item", name === props.selected ? "editor-graph__item--selected" : ""],
				onClick: () => emit("select", name),
				onDragstart: (event: DragEvent) => {
					event.dataTransfer?.setData(entityDrag, name);
					dragging.value = true;
				},
				onDragend: () => { dragging.value = false; },
				onDrop: (event: DragEvent) => { move(event, name); },
				onContextmenu: (event: MouseEvent) => {
					emit("select", name);
					context.Open(event, true, props.canPaste, depth > 0);
				},
			}, name)), dragging.value ? h("div", { class: "editor-graph__root-drop" }, "Scene root") : null, context.Render()]);
		};
	},
});

export default GraphList;
</script>

<style>
.editor-graph { display: flex; flex-direction: column; align-items: stretch; padding: 4px; min-height: 100%; box-sizing: border-box; }
.editor-graph__root-drop { border: 1px dashed var(--kit-line, var(--shadow)); margin-top: 4px; padding: 4px 8px; }
.editor-graph input { color: inherit; background: var(--kit-field); border: 1px solid var(--kit-line); padding: 4px 8px; margin-bottom: 4px; font: inherit; }
.editor-graph__item { appearance: none; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; padding: 2px 8px; cursor: default; }
.editor-graph__item--selected { background: var(--select, #4438ba); color: var(--select-text, white); }
</style>
