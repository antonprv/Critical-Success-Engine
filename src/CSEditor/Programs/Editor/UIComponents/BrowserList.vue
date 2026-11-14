<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, nextTick, ref } from "vue";

const Palette = ["Gold", "Blue", "Green", "Red"];
const Stripe: Record<string, string> = { Gold: "#C4A35A", Blue: "#6A8CAF", Green: "#6A9A6A", Red: "#A86A6A" };

/** Content and Source. New writes into the folder that was chosen. Import does not convert a file. */
const BrowserList = defineComponent({
	name: "BrowserList",
	inheritAttrs: false,
	ui: { name: "Browser list", category: "Editor", size: [320, 220] },
	props: {
		mode: { type: String, default: "content", ui: "Mode" },
		content: { type: String, default: "[]", ui: "Content" },
		source: { type: String, default: "[]", ui: "Source" },
		colors: { type: String, default: "[]", ui: "Colors" },
	},
	emits: ["open", "create", "import", "color", "reset"],
	setup(props, { emit }) {
		const name = ref("Item");
		const selected = ref("");
		const menu = ref<{ x: number; y: number; } | null>(null);
		const root = (): string => props.mode === "source" ? "Source/" : "Content/";
		const folderOf = (path: string): string => {
			if (!path) return root();
			if (path.endsWith("/")) return path;
			const cut = path.lastIndexOf("/");
			return cut < 0 ? root() : path.slice(0, cut + 1);
		};
		const openMenu = (x: number, y: number, path: string): void => {
			selected.value = path;
			menu.value = { x, y };
			void nextTick(() => document.querySelector<HTMLElement>("[data-browser-menu] button")?.focus());
		};
		const create = (kind: string): void => {
			emit("create", JSON.stringify({ Kind: kind, Name: name.value, Folder: folderOf(selected.value) }));
			menu.value = null;
		};
		return () => {
			const paths = JSON.parse(props.mode === "source" ? props.source : props.content) as string[];
			const colors = JSON.parse(props.colors) as { Path: string; Color: string; }[];
			const target = folderOf(selected.value);
			const sourceFolder = target.startsWith("Source/");
			const items: { label: string; run: () => void; }[] = [
				{ label: "New folder", run: () => create("folder") },
			];
			if (sourceFolder) {
				items.push(
					{ label: "New contract", run: () => create("contract") },
					{ label: "New C# component", run: () => create("csharp-component") },
					{ label: "New TS component", run: () => create("ts-component") },
					{ label: "JS script", run: () => create("js-script") },
				);
			} else {
				items.push(
					{ label: "New UI document", run: () => create("ui-document") },
					{ label: "New data asset", run: () => create("data-asset") },
				);
			}
			items.push({ label: "Import", run: () => { emit("import", name.value); menu.value = null; } });
			if (selected.value.endsWith("/")) {
				for (const color of Palette) items.push({ label: color, run: () => { emit("color", JSON.stringify({ Path: selected.value, Color: color })); menu.value = null; } });
				items.push({ label: "Reset color", run: () => { emit("reset", selected.value); menu.value = null; } });
			}
			const onKey = (event: KeyboardEvent): void => {
				if (event.key === "Escape") { menu.value = null; return; }
				if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
					event.preventDefault();
					openMenu(8, 8, selected.value);
					return;
				}
				if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
				event.preventDefault();
				const index = paths.indexOf(selected.value);
				const next = event.key === "ArrowDown" ? Math.min(paths.length - 1, index + 1) : Math.max(0, index - 1);
				selected.value = paths[next] ?? "";
			};
			return h("div", {
				class: "editor-browser",
				"data-browser-list": "true",
				tabindex: 0,
				onKeydown: onKey,
				onContextmenu: (event: MouseEvent) => {
					event.preventDefault();
					openMenu(event.offsetX, event.offsetY, selected.value);
				},
			}, [
				h("label", { class: "editor-browser__action" }, [
					"Name",
					h("input", {
						"aria-label": "Name",
						value: name.value,
						onInput: (event: Event) => { name.value = (event.target as HTMLInputElement).value; },
					}),
				]),
				h("button", { type: "button", class: "editor-browser__command", onClick: (event: MouseEvent) => openMenu(event.offsetX, event.offsetY, selected.value) }, "New"),
				...paths.map((path) => {
					const color = colors.find((entry) => entry.Path === path)?.Color ?? "";
					return h("button", {
						type: "button",
						class: path === selected.value ? "editor-browser__path editor-browser__path--selected" : "editor-browser__path",
						draggable: true,
						style: color && Stripe[color] ? { boxShadow: `inset 4px 0 0 ${Stripe[color]}` } : {},
						onClick: () => { selected.value = path; },
						onContextmenu: (event: MouseEvent) => {
							event.preventDefault();
							event.stopPropagation();
							openMenu(event.offsetX, event.offsetY, path);
						},
						onDragstart: (event: DragEvent) => event.dataTransfer?.setData("text/plain", path),
						onDblclick: () => emit("open", path),
					}, path);
				}),
				menu.value ? h("div", {
					class: "editor-browser__menu",
					"data-browser-menu": "true",
					role: "menu",
					style: { left: `${menu.value.x}px`, top: `${menu.value.y}px` },
				}, items.map((item) => h("button", {
					type: "button",
					role: "menuitem",
					class: "editor-browser__command",
					onClick: item.run,
				}, item.label))) : null,
			]);
		};
	},
});

export default BrowserList;
</script>

<style>
.editor-browser { position: relative; display: flex; flex-direction: column; align-items: stretch; gap: 8px; padding: 8px 8px 36px; }
.editor-browser__action { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.editor-browser__action input { width: 160px; color: inherit; background: transparent; border: 1px solid currentColor; }
.editor-browser__command, .editor-browser__path { appearance: none; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: default; padding: 2px 8px; }
.editor-browser__path--selected { outline: 1px solid currentColor; }
.editor-browser__menu { position: absolute; z-index: 2; display: flex; flex-direction: column; gap: 4px; min-width: 160px; padding: 8px; background: Canvas; color: CanvasText; border: 1px solid currentColor; }
</style>
