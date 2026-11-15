<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, nextTick, ref, Teleport } from "vue";
import { ContentMenu, SourceMenu } from "../../../Modules/ContentBrowser/Source/Factories";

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
		const search = ref("");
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
			void nextTick(() => document.querySelector<HTMLElement>("[data-browser-menu] [role='menuitem']")?.focus());
		};
		const create = (kind: string): void => {
			emit("create", JSON.stringify({ Kind: kind, Name: name.value, Folder: folderOf(selected.value) }));
			menu.value = null;
		};
		return () => {
			const paths = JSON.parse(props.mode === "source" ? props.source : props.content) as string[];
			const colors = JSON.parse(props.colors) as { Path: string; Color: string; }[];
			const target = folderOf(selected.value);
			const make = (label: string, run: () => void): { label: string; run: () => void; } => ({ label, run });
			const groups: { title: string; items: { label: string; run: () => void; }[]; }[] = [
				{ title: "New", items: (target.startsWith("Source/") ? SourceMenu : ContentMenu).map(([kind, label]) => make(label, () => create(kind))) },
				{ title: "File", items: [make("Import", () => { emit("import", name.value); menu.value = null; })] },
			];
			if (selected.value.endsWith("/")) {
				groups.push({
					title: "Color",
					items: [
						...Palette.map((color) => make(color, () => { emit("color", JSON.stringify({ Path: selected.value, Color: color })); menu.value = null; })),
						make("Reset color", () => { emit("reset", selected.value); menu.value = null; }),
					],
				});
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
			const menuNode = menu.value ? h("ul", {
				class: "win-menu",
				"data-browser-menu": "true",
				role: "menu",
				style: { position: "fixed", left: `${menu.value.x}px`, top: `${menu.value.y}px`, zIndex: "3000", maxHeight: "320px", overflowY: "auto" },
			}, groups.flatMap((group) => [
				h("li", { class: "win-menu__item win-menu__item--disabled", role: "presentation" }, group.title),
				...group.items.map((item) => h("li", {
					role: "menuitem",
					tabindex: 0,
					class: "win-menu__item",
					onClick: item.run,
				}, item.label)),
			])) : null;
			const root = document.querySelector(".win-root");
			return h("div", {
				class: "editor-browser",
				"data-browser-list": "true",
				tabindex: 0,
				onKeydown: onKey,
				onContextmenu: (event: MouseEvent) => {
					event.preventDefault();
					openMenu(event.clientX, event.clientY, selected.value);
				},
			}, [
				h("div", { class: "editor-browser__toolbar" }, [
				h("label", { class: "editor-browser__action" }, [
					"Name",
					h("input", {
						"aria-label": "Name",
						value: name.value,
						onInput: (event: Event) => { name.value = (event.target as HTMLInputElement).value; },
					}),
				]),
				h("button", { type: "button", class: "editor-browser__command", onClick: (event: MouseEvent) => openMenu(event.clientX, event.clientY, selected.value) }, "New"),
				h("input", { type: "search", placeholder: "Search assets…", "aria-label": "Search assets", value: search.value, onKeydown: (event: KeyboardEvent) => event.stopPropagation(), onInput: (event: Event) => { search.value = (event.target as HTMLInputElement).value; } }),
				]),
				h("div", { class: "editor-browser__items" }, paths.filter((path) => path.toLowerCase().includes(search.value.toLowerCase())).map((path) => {
					const color = colors.find((entry) => entry.Path === path)?.Color ?? "";
					return h("button", {
						type: "button",
						"aria-label": path,
						title: path,
						class: path === selected.value ? "editor-browser__path editor-browser__path--selected" : "editor-browser__path",
						draggable: true,
						style: color && Stripe[color] ? { boxShadow: `inset 4px 0 0 ${Stripe[color]}` } : {},
						onClick: () => { selected.value = path; },
						onContextmenu: (event: MouseEvent) => {
							event.preventDefault();
							event.stopPropagation();
							openMenu(event.clientX, event.clientY, path);
						},
						onDragstart: (event: DragEvent) => event.dataTransfer?.setData("text/plain", path),
						onDblclick: () => emit("open", path),
					}, [h("span", { class: ["editor-browser__icon", path.endsWith("/") ? "editor-browser__icon--folder" : ""], "aria-hidden": "true" }, path.endsWith("/") ? "" : path.endsWith(".ui.json") ? "UI" : path.split(".").at(-1)?.toUpperCase()), h("span", { class: "editor-browser__filename" }, path.replace(/\/$/, "").split("/").at(-1))]);
				})),
				menuNode && root ? h(Teleport, { to: root }, [menuNode]) : menuNode,
			]);
		};
	},
});

export default BrowserList;
</script>

<style>
.editor-browser { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; }
.editor-browser__toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 4px 8px; border-bottom: 1px solid var(--kit-line); }
.editor-browser__toolbar input[type="search"] { margin-inline-start: auto; min-width: 0; max-width: 45%; color: inherit; background: var(--kit-field); border: 1px solid var(--kit-line); padding: 4px 8px; }
.editor-browser__items { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); grid-auto-rows: max-content; gap: 8px; padding: 8px; overflow: auto; }
.editor-browser__path { min-width: 0; display: grid; justify-items: center; gap: 4px; border-radius: 4px; }
.editor-browser__path:hover { background: var(--bb-hover, var(--cf-hover)); }
.editor-browser__icon { display: grid; place-items: center; width: 48px; height: 40px; color: var(--kit-ink); border-radius: 4px; background: var(--kit-field); border: 1px solid var(--kit-line); font-size: 10px; }
.editor-browser__icon--folder { height: 32px; margin-top: 8px; border: 0; background: #ad8747; position: relative; }
.editor-browser__icon--folder::before { content: ""; position: absolute; top: -4px; left: 0; width: 20px; height: 8px; background: inherit; border-radius: 4px; }
.editor-browser__filename { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.editor-browser__action { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.editor-browser__action input { width: 160px; color: var(--kit-ink, inherit); background: var(--kit-field, transparent); border: 1px solid var(--kit-line, currentColor); border-radius: 2px; font: inherit; padding: 2px 6px; }
.editor-browser__command, .editor-browser__path { appearance: none; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: default; padding: 2px 8px; }
.editor-browser__path--selected { outline: 1px solid currentColor; }
</style>
