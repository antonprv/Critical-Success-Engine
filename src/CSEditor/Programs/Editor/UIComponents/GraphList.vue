<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, ref, watch, type VNode } from "vue";
import { UseSceneContextMenu } from "./SceneContextMenu";
import { EntityActionLabel } from "../Source/SceneActionLabels";
import type { FLiveViewportPose } from "../../../Modules/SceneEdit/Source/LivePoses";
import { PhysicalCode } from "../Source/EditorKeymap";

interface FEditorGraphNode { Name: string; Parent?: string; }

/** Keeps saved names. A verified list hides entities it omits and lifts a child whose parent is hidden. */
function ShownNodes(nodes: readonly FEditorGraphNode[], liveText: string): FEditorGraphNode[] {
	let poses: Pick<FLiveViewportPose, "Name">[] | null = null;
	let hideMissing = false;
	try {
		const value = JSON.parse(liveText) as unknown;
		if (Array.isArray(value)) poses = value as Pick<FLiveViewportPose, "Name">[];
		else if (value && typeof value === "object" && Array.isArray((value as { poses?: unknown }).poses)) {
			const body = value as { poses: Pick<FLiveViewportPose, "Name">[]; hideMissing?: unknown };
			poses = body.poses;
			hideMissing = body.hideMissing === true;
		}
	} catch { /* An unreadable overlay leaves the saved names in place. */ }
	if (!poses || (poses.length === 0 && !hideMissing)) return [...nodes];
	const named = new Set(poses.map((pose) => pose.Name));
	const kept = hideMissing ? nodes.filter((node) => named.has(node.Name)) : [...nodes];
	const present = new Set(kept.map((node) => node.Name));
	const parentOf = new Map(nodes.map((node) => [node.Name, node.Parent]));
	return kept.map((node) => {
		let parent = node.Parent;
		while (parent && !present.has(parent)) parent = parentOf.get(parent);
		return parent ? { Name: node.Name, Parent: parent } : { Name: node.Name };
	});
}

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
		livePoses: { type: String, default: "[]" },
	},
	emits: ["select", "drop", "delete", "create", "duplicate", "undo", "redo", "order", "copy", "cut", "paste", "sceneCommand", "reparent"],
	setup(props, { emit }) {
		const search = ref("");
		const dragging = ref(false);
		const collapsed = ref(new Set<string>());
		const rootOpen = ref(true);
		const savedNodes = (): FEditorGraphNode[] => {
			const hierarchy = JSON.parse(props.hierarchy) as FEditorGraphNode[];
			return hierarchy.length ? hierarchy : (JSON.parse(props.names) as string[]).map((Name) => ({ Name }));
		};
		const toggle = (name: string): void => {
			if (collapsed.value.has(name)) collapsed.value.delete(name);
			else collapsed.value.add(name);
		};
		watch(() => [props.selected, props.hierarchy, props.livePoses], () => {
			const parents = new Map(ShownNodes(savedNodes(), props.livePoses).map((node) => [node.Name, node.Parent]));
			for (let parent = parents.get(props.selected); parent; parent = parents.get(parent)) collapsed.value.delete(parent);
		});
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
			const nodes = ShownNodes(savedNodes(), props.livePoses);
			const children = new Map<string | undefined, string[]>();
			for (const { Name, Parent } of nodes) {
				const siblings = children.get(Parent) ?? [];
				siblings.push(Name);
				children.set(Parent, siblings);
			}
			const names: string[] = [];
			const filter = search.value.trim().toLowerCase();
			const matches = (name: string): boolean => name.toLowerCase().includes(filter) || (children.get(name) ?? []).some(matches);
			const branch = (parent: string | undefined, depth: number): VNode => h("ul", (children.get(parent) ?? []).filter(matches).map((name) => {
				names.push(name);
				const expandable = Boolean(children.get(name)?.length);
				const open = Boolean(filter) || !collapsed.value.has(name);
				return h("li", { key: name }, [
					h("div", { class: "editor-tree__row" }, [
						expandable ? h("button", {
							type: "button", class: "editor-tree__toggle", "aria-expanded": open, "aria-label": `${open ? "Collapse" : "Expand"} ${name}`,
							onClick: () => toggle(name),
						}) : h("span", { class: "editor-tree__spacer" }),
						h("button", {
							type: "button", draggable: true, "data-depth": depth, "aria-pressed": name === props.selected,
							class: ["editor-graph__item", name === props.selected && "editor-graph__item--selected"],
							onClick: () => emit("select", name),
							onDragstart: (event: DragEvent) => {
								event.dataTransfer?.setData(entityDrag, name);
								dragging.value = true;
							},
							onDragend: () => { dragging.value = false; },
							onDrop: (event: DragEvent) => { if (move(event, name)) collapsed.value.delete(name); },
							onContextmenu: (event: MouseEvent) => {
								emit("select", name);
								context.Open(event, true, props.canPaste, depth > 0);
							},
						}, name),
					]),
					expandable && open ? branch(name, depth + 1) : null,
				]);
			}));
			const tree = rootOpen.value || filter ? branch(undefined, 0) : null;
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
					const code = PhysicalCode(event);
					if (code === "ContextMenu" || (event.shiftKey && code === "F10")) {
						context.Open(event, Boolean(props.selected), props.canPaste, nodes.some((node) => node.Name === props.selected && node.Parent));
						return;
					}
					if (code === "Delete" || code === "Backspace") {
						event.preventDefault();
						emit("delete");
						return;
					}
					if (code === "Insert") {
						event.preventDefault();
						emit("create");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && code === "KeyD") {
						event.preventDefault();
						emit("duplicate");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && code === "KeyZ") {
						event.preventDefault();
						emit(event.shiftKey ? "redo" : "undo");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && code === "KeyY") {
						event.preventDefault();
						emit("redo");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && (code === "ArrowUp" || code === "ArrowDown")) {
						event.preventDefault();
						emit("order", code === "ArrowUp" ? "-1" : "1");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && code === "KeyC") {
						event.preventDefault();
						emit("copy");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && code === "KeyX") {
						event.preventDefault();
						emit("cut");
						return;
					}
					if ((event.ctrlKey || event.metaKey) && code === "KeyV") {
						event.preventDefault();
						emit("paste");
						return;
					}
					if (!event.ctrlKey && !event.altKey && !event.metaKey && /^Key[A-Z]$/.test(code)) {
						const letter = code.slice(3).toLowerCase();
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
					if (code !== "ArrowUp" && code !== "ArrowDown" && code !== "Home" && code !== "End") return;
					event.preventDefault();
					if (code === "Home" || code === "End") {
						const edge = code === "Home" ? names[0] : names[names.length - 1];
						if (edge && edge !== props.selected) emit("select", edge);
						return;
					}
					if (code === "ArrowUp" || code === "ArrowDown") {
						const index = names.indexOf(props.selected);
						const step = code === "ArrowDown" ? 1 : -1;
						const next = names[index + step] ?? (index < 0 ? names[0] : undefined);
						if (next) emit("select", next);
					}
				},
			}, [
				h("button", {
					type: "button", class: "win-button editor-graph__add-entity", "data-add-entity": "hierarchy", "aria-haspopup": "menu",
					onClick: (event: MouseEvent) => context.Open(event, false, props.canPaste, false, true),
					onKeydown: (event: KeyboardEvent) => event.stopPropagation(),
				}, EntityActionLabel()),
				h("input", { type: "search", placeholder: "Search…", "aria-label": "Search entities", value: search.value, onKeydown: (event: KeyboardEvent) => event.stopPropagation(), onInput: (event: Event) => { search.value = (event.target as HTMLInputElement).value; } }),
				h("ul", { class: "editor-tree", "aria-label": "Scene hierarchy" }, [h("li", [
					h("div", { class: ["editor-tree__row", dragging.value && "editor-graph__root-drop"] }, [
						h("button", { type: "button", class: "editor-tree__toggle", "aria-label": tree ? "Collapse Scene" : "Expand Scene", "aria-expanded": Boolean(tree), onClick: () => { rootOpen.value = !rootOpen.value; } }),
						h("button", { type: "button", class: "editor-graph__item", onClick: () => emit("select", "") }, "Scene root"),
					]),
					tree,
				])]),
				context.Render(),
			]);
		};
	},
});

export default GraphList;
</script>

<style>
.editor-graph { display: flex; flex-direction: column; align-items: stretch; padding: 4px; min-height: 100%; box-sizing: border-box; }
.editor-graph__root-drop { outline: 1px dashed var(--kit-primary, var(--select)); outline-offset: -1px; }
.editor-graph__add-entity { align-self: flex-start; margin-bottom: 4px; }
.editor-graph input { color: inherit; background: var(--kit-field); border: 1px solid var(--kit-line); padding: 4px 8px; margin-bottom: 4px; font: inherit; }
.editor-graph__item { flex: 1; appearance: none; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; padding: 2px 4px; cursor: default; }
.editor-graph__item--selected { background: rgb(0 0 0 / 17%); }
.tw-dark .editor-graph__item--selected { background: rgb(255 255 255 / 19%); }
</style>
