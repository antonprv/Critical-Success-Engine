<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, nextTick, onBeforeUnmount, ref, Teleport, watch, type VNode } from "vue";
import { ContentMenu, SourceMenu } from "../../../Modules/ContentBrowser/Source/Factories";
import { IsMapModelPath } from "../../../../CSEngine/Core/Source/Engine/Projects/MapModelPath";
import { IsMapPath } from "../../../Modules/SceneEdit/Source/MapSceneSource";

const Palette = ["Gold", "Blue", "Green", "Red"];
const Stripe: Record<string, string> = { Gold: "#C4A35A", Blue: "#6A8CAF", Green: "#6A9A6A", Red: "#A86A6A" };

function FolderIcon(compact: boolean, color?: string): VNode {
	return h("svg", {
		class: ["editor-browser__folder-icon", compact ? "editor-browser__folder-icon--small" : ""],
		"aria-hidden": "true", viewBox: "0 0 24 20", style: { "--folder-tint": color },
	}, [
		h("path", { class: "editor-browser__folder-back", d: "M2 17V3h7l2 3h10v11z" }),
		h("path", { class: "editor-browser__folder-front", d: "M2 17.5 4 8h18l-2 9.5z" }),
	]);
}

/** Content and Source. New and imported files use the selected folder. */
const BrowserList = defineComponent({
	name: "BrowserList",
	inheritAttrs: false,
	ui: { name: "Browser list", category: "Editor", size: [320, 220] },
	props: {
		mode: { type: String, default: "content", ui: "Mode" },
		content: { type: String, default: "[]", ui: "Content" },
		source: { type: String, default: "[]", ui: "Source" },
		colors: { type: String, default: "[]", ui: "Colors" },
		renameResult: { type: String, default: "" },
	},
	emits: ["open", "create", "import", "importFolder", "place", "color", "reset", "rename", "inspectMap", "updateMapPreview"],
	setup(props, { emit }) {
		const name = ref("Item");
		const selected = ref("");
		const root = (): string => props.mode === "source" ? "Source/" : "Content/";
		const directory = ref(root());
		const expanded = ref(new Set([root()]));
		const search = ref("");
		const menu = ref<{ x: number; y: number; } | null>(null);
		const menuElement = ref<HTMLElement>();
		const editing = ref<{ path: string; name: string; pending: boolean; error: string; }>();
		const renameInput = ref<HTMLInputElement>();
		const importInput = ref<HTMLInputElement>();
		const importFolderInput = ref<HTMLInputElement>();
		let importFolder = "Content/";
		const startRename = (path: string): void => {
			if (!path || path === root()) return;
			menu.value = null;
			editing.value = { path, name: path.replace(/\/$/, "").split("/").at(-1) ?? "", pending: false, error: "" };
			void nextTick(() => { renameInput.value?.focus(); renameInput.value?.select(); });
		};
		watch(() => props.renameResult, (raw) => {
			if (!raw || !editing.value) return;
			const result = JSON.parse(raw) as { From: string; Path?: string; Error?: string; };
			if (result.From !== editing.value.path) return;
			if (!result.Path) {
				editing.value.pending = false;
				editing.value.error = result.Error ?? "Rename failed.";
				void nextTick(() => renameInput.value?.focus());
				return;
			}
			if (directory.value.startsWith(result.From)) directory.value = result.Path + directory.value.slice(result.From.length);
			if (result.Path.endsWith("/")) {
				for (const path of [...expanded.value]) {
					if (!path.startsWith(result.From)) continue;
					expanded.value.delete(path);
					expanded.value.add(result.Path + path.slice(result.From.length));
				}
			}
			selected.value = result.Path;
			editing.value = undefined;
		});
		const outside = (event: PointerEvent): void => {
			if (!menuElement.value?.contains(event.target as Node)) menu.value = null;
		};
		watch(menu, (value) => {
			if (value) document.addEventListener("pointerdown", outside, true);
			else document.removeEventListener("pointerdown", outside, true);
		});
		onBeforeUnmount(() => document.removeEventListener("pointerdown", outside, true));
		const current = (): string => directory.value || root();
		const browse = (path: string): void => {
			directory.value = path;
			selected.value = "";
			for (let ancestor = path; ancestor; ancestor = ancestor.slice(0, ancestor.lastIndexOf("/", ancestor.length - 2) + 1)) {
				expanded.value.add(ancestor);
			}
		};
		watch(() => props.mode, () => {
			browse(root());
			search.value = "";
			menu.value = null;
			editing.value = undefined;
		});
		const folderOf = (path: string): string => {
			if (!path) return current();
			if (path.endsWith("/")) return path;
			const cut = path.lastIndexOf("/");
			return cut < 0 ? root() : path.slice(0, cut + 1);
		};
		const openMenu = (x: number, y: number, path: string): void => {
			selected.value = path;
			menu.value = { x, y };
			void nextTick(() => {
				const node = menuElement.value;
				if (!node || !menu.value) return;
				node.style.left = `${Math.max(0, Math.min(x, window.innerWidth - node.offsetWidth))}px`;
				node.style.top = `${Math.max(0, Math.min(y, window.innerHeight - node.offsetHeight))}px`;
				node.querySelector<HTMLElement>("[role='menuitem']")?.focus();
			});
		};
		const create = (kind: string): void => {
			emit("create", JSON.stringify({ Kind: kind, Name: name.value, Folder: folderOf(selected.value) }));
			menu.value = null;
		};
		return () => {
			const items = JSON.parse(props.mode === "source" ? props.source : props.content) as string[];
			const folders = new Set([root()]);
			const files = new Set<string>();
			for (const path of items) {
				if (!path.startsWith(root()) || path.split("/").some((segment) => segment.startsWith("."))) continue;
				if (!path.endsWith("/")) files.add(path);
				for (let index = path.indexOf("/", root().length); index >= 0; index = path.indexOf("/", index + 1)) {
					folders.add(path.slice(0, index + 1));
				}
			}
			const parent = (path: string): string => path.slice(0, path.lastIndexOf("/", path.length - (path.endsWith("/") ? 2 : 1)) + 1);
			const filename = (path: string): string => path.slice(parent(path).length).replace(/\/$/, "");
			const children = (paths: Iterable<string>, path: string): string[] =>
				[...paths].filter((item) => parent(item) === path).sort((a, b) => filename(a).localeCompare(filename(b)));
			const active = folders.has(current()) ? current() : root();
			const paths = [...children(folders, active), ...children(files, active)]
				.filter((path) => filename(path).toLowerCase().includes(search.value.toLowerCase()));
			const colors = JSON.parse(props.colors) as { Path: string; Color: string; }[];
			const target = folderOf(selected.value);
			const make = (label: string, run: () => void): { label: string; run: () => void; } => ({ label, run });
			const groups: { title: string; items: { label: string; run: () => void; }[]; }[] = [
				{ title: "New", items: (target.startsWith("Source/") ? SourceMenu : ContentMenu).map(([kind, label]) => make(label, () => create(kind))) },
				{ title: "File", items: [make("Import", () => {
					if (!target.startsWith("Content/")) emit("import", name.value);
					else { importFolder = target; importInput.value?.click(); }
					menu.value = null;
				})] },
			];
			if (target.startsWith("Content/")) groups[1]!.items.push(make("Import model folder…", () => {
				importFolder = target; importFolderInput.value?.click(); menu.value = null;
			}));
			if (selected.value) groups[1]!.items.unshift(make("Open", () => {
				if (selected.value.endsWith("/")) browse(selected.value);
				else emit("open", selected.value);
				menu.value = null;
			}));
			if (IsMapPath(selected.value)) groups[1]!.items.push(make("Update preview", () => {
				emit("updateMapPreview", selected.value);
				menu.value = null;
			}));
			if (selected.value.startsWith("Content/") && /\.(gltf|glb)$/i.test(selected.value)) {
				groups[1]!.items.push(make("Add to scene", () => { emit("place", selected.value); menu.value = null; }));
			}
			if (selected.value && selected.value !== root()) groups[1]!.items.push(make("Rename", () => startRename(selected.value)));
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
				if (event.key === "F2") {
					event.preventDefault();
					event.stopPropagation();
					const target = (event.target as Element | null)?.closest<HTMLElement>("[data-browser-path]");
					startRename(target?.dataset["browserPath"] ?? selected.value);
					return;
				}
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
				ref: menuElement,
				class: "win-menu",
				"data-browser-menu": "true",
				role: "menu",
				onKeydown: (event: KeyboardEvent) => {
					if (event.key !== "Escape") return;
					event.stopPropagation();
					menu.value = null;
				},
				style: { position: "fixed", left: `${menu.value.x}px`, top: `${menu.value.y}px`, zIndex: "3000", maxHeight: "320px", overflowY: "auto" },
			}, groups.flatMap((group) => [
				h("li", { class: "win-menu__item win-menu__item--disabled", role: "presentation" }, group.title),
				...group.items.map((item) => h("li", {
					role: "menuitem",
					tabindex: 0,
					class: "win-menu__item",
					onClick: item.run,
					onKeydown: (event: KeyboardEvent) => {
						if (event.key !== "Enter" && event.key !== " ") return;
						event.preventDefault();
						item.run();
					},
				}, item.label)),
			])) : null;
			const tree = (path: string): VNode => {
				const folder = path.endsWith("/");
				const nested = folder ? [...children(folders, path), ...children(files, path)] : [];
				const isExpanded = expanded.value.has(path);
				const toggle = (): void => {
					if (isExpanded) expanded.value.delete(path);
					else expanded.value.add(path);
				};
				const color = colors.find((entry) => entry.Path === path)?.Color ?? "";
				return h("li", { key: path }, [
					h("div", { class: "editor-tree__row editor-browser__folder-row" }, [
						nested.length ? h("button", { type: "button", class: "editor-tree__toggle", "aria-label": `${isExpanded ? "Collapse" : "Expand"} ${filename(path)}`, "aria-expanded": isExpanded, onClick: toggle }) : h("span", { class: "editor-tree__spacer" }),
						h("button", {
							type: "button", class: "editor-browser__node", "data-browser-path": path, "aria-current": active === path ? "location" : undefined, title: path,
							"aria-pressed": selected.value === path,
							onClick: () => {
								selected.value = path;
								if (IsMapPath(path)) emit("inspectMap", path);
							},
							onDblclick: () => folder ? browse(path) : emit("open", path),
							onKeydown: (event: KeyboardEvent) => {
								if (event.key !== "Enter") return;
								event.preventDefault();
								if (folder) browse(path);
								else emit("open", path);
							},
							onContextmenu: (event: MouseEvent) => {
								event.preventDefault();
								event.stopPropagation();
								openMenu(event.clientX, event.clientY, path);
							},
						}, [folder ? FolderIcon(true, Stripe[color]) : h("span", { class: "editor-tree__file", "aria-hidden": "true" }), filename(path)]),
					]),
					isExpanded && nested.length ? h("ul", nested.map(tree)) : null,
				]);
			};
			const overlay = document.querySelector(".win-root");
			return h("div", {
				class: "editor-browser",
				"data-browser-list": "true",
				tabindex: 0,
				onKeydown: onKey,
				onContextmenu: (event: MouseEvent) => {
					event.preventDefault();
					openMenu(event.clientX, event.clientY, active);
				},
			}, [
				h("input", { ref: importInput, type: "file", accept: ".gltf,.glb", style: { display: "none" },
					onChange: (event: Event) => {
						const input = event.target as HTMLInputElement, file = input.files?.[0];
						if (file) emit("import", { Folder: importFolder, File: file });
						input.value = "";
					},
				}),
				h("input", { ref: importFolderInput, type: "file", webkitdirectory: "", multiple: true, style: { display: "none" },
					onChange: (event: Event) => {
						const input = event.target as HTMLInputElement, files = Array.from(input.files ?? []);
						if (files.length) emit("importFolder", { Folder: importFolder, Files: files });
						input.value = "";
					},
				}),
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
			h("div", { class: "editor-browser__body" }, [
				h("nav", { class: "editor-browser__tree", "aria-label": "Asset folders", onKeydown: (event: KeyboardEvent) => { if (event.key.startsWith("Arrow")) event.stopPropagation(); } }, [h("ul", { class: "editor-tree" }, [tree(root())])]),
				h("div", { class: "editor-browser__directory" }, [
				h("div", { class: "editor-browser__location" }, [
					h("button", { type: "button", class: "editor-browser__command", "aria-label": "Parent folder", disabled: active === root(), onClick: () => browse(parent(active)) }, "↑"),
					h("span", active),
				]),
				editing.value ? h("form", {
					class: "editor-browser__rename",
					onSubmit: (event: SubmitEvent) => {
						event.preventDefault();
						const draft = editing.value;
						if (!draft || draft.pending || !draft.name) return;
						draft.pending = true;
						emit("rename", JSON.stringify({ Path: draft.path, Name: draft.name }));
					},
					onKeydown: (event: KeyboardEvent) => {
						event.stopPropagation();
						if (event.key === "Escape" && !editing.value?.pending) editing.value = undefined;
					},
				}, [
					h("input", {
						ref: renameInput, class: "win-textbox", "aria-label": "New name", value: editing.value.name, disabled: editing.value.pending,
						onInput: (event: Event) => { if (editing.value) editing.value.name = (event.target as HTMLInputElement).value; },
					}),
					h("button", { type: "submit", class: "win-button", disabled: editing.value.pending }, "Rename"),
					editing.value.error ? h("span", { role: "alert" }, editing.value.error) : null,
				]) : null,
				h("div", { class: "editor-browser__items" }, paths.map((path) => {
					const color = colors.find((entry) => entry.Path === path)?.Color ?? "";
					return h("button", {
						type: "button",
						"aria-label": path,
						"data-browser-path": path,
						"aria-pressed": path === selected.value,
						title: path,
						class: path === selected.value ? "editor-browser__path editor-browser__path--selected" : "editor-browser__path",
						draggable: true,
						onClick: () => {
							selected.value = path;
							if (IsMapPath(path)) emit("inspectMap", path);
						},
						onContextmenu: (event: MouseEvent) => {
							event.preventDefault();
							event.stopPropagation();
							openMenu(event.clientX, event.clientY, path);
						},
						onDragstart: (event: DragEvent) => {
							event.dataTransfer?.setData("text/plain", path);
							if (IsMapModelPath(path)) event.dataTransfer?.setData("application/x-cse-model", path);
							if (path.startsWith("Source/") && /\.(?:ts|cs)$/i.test(path)) event.dataTransfer?.setData("application/x-cse-source", path);
						},
						onDblclick: () => path.endsWith("/") ? browse(path) : emit("open", path),
						onKeydown: (event: KeyboardEvent) => {
							if (event.key !== "Enter") return;
							event.preventDefault();
							if (path.endsWith("/")) browse(path);
							else emit("open", path);
						},
					}, [
						path.endsWith("/") ? FolderIcon(false, Stripe[color]) : h("span", { class: "editor-browser__icon", "aria-hidden": "true" }, path.endsWith(".ui.json") ? "UI" : path.split(".").at(-1)?.toUpperCase()),
						h("span", { class: "editor-browser__filename" }, filename(path)),
					]);
				})),
				]),
			]),
				menuNode && overlay ? h(Teleport, { to: overlay }, [menuNode]) : menuNode,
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
.editor-browser__body { display: grid; grid-template-columns: clamp(112px, 22%, 224px) minmax(0, 1fr); min-height: 0; flex: 1; }
.editor-browser__tree { overflow: auto; border-inline-end: 1px solid var(--kit-line); padding: 4px; }
.editor-browser__node { display: flex; align-items: center; white-space: nowrap; }
.editor-browser__directory { display: flex; flex-direction: column; min-height: 0; }
.editor-browser__location { display: flex; align-items: center; gap: 4px; padding: 4px 8px; border-bottom: 1px solid var(--kit-line); overflow-wrap: anywhere; }
.editor-browser__location button:disabled { opacity: .45; }
.editor-browser__rename { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; padding: 4px 8px; }
.editor-browser__rename input { flex: 1; min-width: 0; }
.editor-browser__rename [role="alert"] { flex-basis: 100%; }
.editor-browser__tree, .editor-browser__items { user-select: none; }
.editor-browser__items { grid-template-columns: repeat(auto-fill, minmax(76px, 84px)); gap: 4px; align-content: start; }
.editor-browser__path { min-width: 0; display: grid; justify-items: center; gap: 4px; border-radius: 4px; }
.editor-browser__icon { display: grid; place-items: center; width: 48px; height: 40px; color: var(--kit-ink); border-radius: 4px; background: var(--kit-field); border: 1px solid var(--kit-line); font-size: 10px; }
.editor-browser__folder-icon {
	--folder-fill: var(--folder-tint, color-mix(in srgb, var(--kit-primary, var(--accent)) 55%, var(--kit-panel, var(--face))));
	--folder-edge: color-mix(in srgb, var(--folder-fill) 65%, var(--kit-ink, var(--text)));
	width: 48px;
	height: 40px;
	stroke: var(--folder-edge);
	stroke-width: 1;
	stroke-linejoin: round;
}
.editor-browser__folder-icon--small { width: 14px; height: 14px; margin-inline-end: 4px; vertical-align: middle; }
.editor-browser__folder-front { fill: var(--folder-fill); }
.editor-browser__folder-back { fill: color-mix(in srgb, var(--folder-fill) 68%, var(--folder-edge)); }
.win-kit--classic .editor-browser__folder-icon {
	--folder-fill: var(--folder-tint, #f5d570);
	--folder-edge: color-mix(in srgb, var(--folder-fill) 62%, #3b3021);
	stroke-linejoin: miter;
}
.win-family--luna .editor-browser__folder-icon {
	--folder-fill: var(--folder-tint, color-mix(in srgb, #ffd267 76%, var(--face)));
	stroke-linejoin: round;
}
.editor-browser__filename { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.editor-browser__action { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.editor-browser__action input { width: 160px; color: var(--kit-ink, inherit); background: var(--kit-field, transparent); border: 1px solid var(--kit-line, currentColor); border-radius: 2px; font: inherit; padding: 2px 6px; }
.editor-browser__command, .editor-browser__path, .editor-browser__node { appearance: none; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: default; padding: 2px 8px; }
.editor-browser__node { padding-inline: 4px; }
</style>
