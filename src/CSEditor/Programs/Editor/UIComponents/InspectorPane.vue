<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, getCurrentInstance, h, nextTick, onBeforeUnmount, ref, shallowRef, Teleport, Transition, useId, watch, type Component, type VNode } from "vue";
import { EnsureQuasar, FindQuasarComponent, LoadQuasarComponent, WinIcon } from "@cse/ui";
import type { EComponentSubsystem } from "../../../../CSEngine/Core/Source/Engine/Core/ComponentPresentation";
import { MapMeshPresets } from "../../../../CSEngine/Core/Source/Engine/Components/MapMeshSelection";
import { IsMapModelPath } from "../../../../CSEngine/Core/Source/Engine/Projects/MapModelPath";
import { ComponentActionLabel } from "../Source/SceneActionLabels";
import { RenderInspectorLiveValue } from "../Source/InspectorLiveValueView";
import type { FLiveInspectorValue } from "../Source/EditorLiveInspector";
import ContentModelDialog from "./ContentModelDialog.vue";
import type { FInspectorRow as Row } from "../../../Modules/SceneEdit/Source/InspectorRows";

interface FInspectorComponentChoice { Name: string; DisplayName?: string; Category: string; Path?: string; Icon?: string; Subsystem?: EComponentSubsystem; }

/** Public Expose fields can be typed. Private fields are text only. Component headers can be removed. */
const InspectorPane = defineComponent({
	name: "InspectorPane",
	inheritAttrs: false,
	ui: { name: "Inspector pane", category: "Editor", size: [260, 360] },
	props: {
		rows: { type: String, default: "[]", ui: "Rows" },
		liveFields: { type: String, default: "[]" },
		catalog: { type: String, default: "[]", ui: "Catalog" },
		models: { type: String, default: "[]" },
		mapPreview: { type: String, default: "" },
		notice: { type: String, default: "" },
	},
	emits: ["edit", "add", "remove", "append", "drop", "moveListUp", "moveListDown", "addDictionaryEntry", "removeDictionaryEntry", "reset", "applyTransform", "transformPresence", "undo", "redo", "updateMapPreview", "captureFirstMapPreview"],
	setup(props, { emit }) {
		const app = getCurrentInstance()!.appContext.app;
		const picker = shallowRef<Component>();
		const assetRow = ref("");
		const colorRow = ref("");
		const pickerError = ref("");
		const EditRow = (row: Row, text: string): void => {
			emit("edit", JSON.stringify({ Declared: row.Declared, Text: text }));
		};
		const OpenColor = async (row: Row): Promise<void> => {
			colorRow.value = row.Declared;
			pickerError.value = "";
			try {
				const definition = FindQuasarComponent("q-color");
				if (!definition) throw new Error("Color picker unavailable.");
				const [, color] = await Promise.all([EnsureQuasar(app), LoadQuasarComponent(definition)]);
				picker.value = color;
			} catch { pickerError.value = "Color picker unavailable."; }
		};
		const adding = ref(false);
		const modal = ref(false);
		const filterBy = ref("All");
		const filterSlide = ref("");
		const origins = ["All", "Custom", "Source", "Engine"];
		const chooseFilter = (name: string): void => {
			const next = origins.indexOf(name);
			const previous = origins.indexOf(filterBy.value);
			filterSlide.value = next === previous ? "" : next > previous ? "editor-inspector__component-list--next" : "editor-inspector__component-list--prev";
			filterBy.value = name;
		};
		const context = ref<{ left: string; top: string; }>();
		const contextMenu = ref<HTMLElement>();
		const collapsed = ref(new Set<string>());
		const addButton = ref<HTMLButtonElement>();
		const popup = ref<HTMLElement>();
		const query = ref("");
		const sourcePath = ref("");
		const position = ref<Record<string, string>>({});
		const choicesId = useId();
		const transformDraft = ref<Record<string, string>>({});
		const CommitTransformField = (row: Row): void => {
			const text = transformDraft.value[row.Declared];
			if (text === undefined) return;
			delete transformDraft.value[row.Declared];
			emit("applyTransform", JSON.stringify({ [row.Declared]: text }));
		};
		const resetTransform = (): void => {
			transformDraft.value = {};
			emit("reset");
		};
		watch(() => JSON.stringify((JSON.parse(props.rows) as Row[]).filter(
			(row) => row.Declared === "Entity.Name" || row.Declared.startsWith("Transform."),
		)), () => { transformDraft.value = {}; });
		const closeChoices = (restoreFocus = false): void => {
			adding.value = false;
			modal.value = false;
			context.value = undefined;
			document.removeEventListener("pointerdown", outside, true);
			if (restoreFocus) addButton.value?.focus();
		};
		const outside = (event: PointerEvent): void => {
			const target = event.target as Node;
			if (!modal.value && !contextMenu.value?.contains(target) && !popup.value?.contains(target) && !addButton.value?.contains(target)) closeChoices();
		};
		const openChoices = (path = "", large = false): void => {
			const bounds = addButton.value?.getBoundingClientRect();
			if (!bounds) return;
			const below = window.innerHeight - bounds.bottom - 8;
			const above = bounds.top - 8;
			const openAbove = below < 224 && above > below;
			position.value = {
				left: `${bounds.left}px`, width: `${bounds.width}px`,
				[openAbove ? "bottom" : "top"]: `${(openAbove ? window.innerHeight - bounds.top : bounds.bottom) + 4}px`,
				maxHeight: `${Math.min(320, openAbove ? above : below)}px`,
			};
			query.value = "";
			sourcePath.value = path;
			context.value = undefined;
			modal.value = large;
			filterBy.value = "All";
			adding.value = true;
			document.addEventListener("pointerdown", outside, true);
			void nextTick(() => popup.value?.querySelector("input")?.focus());
		};
		const openContext = (event: MouseEvent | KeyboardEvent): void => {
			event.preventDefault();
			closeChoices();
			const bounds = addButton.value?.getBoundingClientRect();
			const x = event instanceof MouseEvent ? event.clientX : bounds?.left ?? 0;
			const y = event instanceof MouseEvent ? event.clientY : bounds?.top ?? 0;
			context.value = { left: `${Math.min(x, window.innerWidth - 176)}px`, top: `${Math.min(y, window.innerHeight - 80)}px` };
			document.addEventListener("pointerdown", outside, true);
			void nextTick(() => contextMenu.value?.querySelector("button")?.focus());
		};
		const pick = (name: string): void => {
			closeChoices(true);
			emit("add", name);
		};
		watch(() => props.rows, () => { closeChoices(); assetRow.value = ""; });
		onBeforeUnmount(() => closeChoices());
		return () => {
			if (props.mapPreview) {
				const preview = JSON.parse(props.mapPreview) as {
					path: string; image?: string; loading?: boolean; error?: string;
					stats?: { entities: number; components: number };
				};
				return h("section", { class: "editor-inspector", "aria-label": "Map properties" }, [
					h("p", preview.path),
					preview.stats && h("dl", [
						h("dt", "Entities"), h("dd", String(preview.stats.entities)),
						h("dt", "Components"), h("dd", String(preview.stats.components)),
					]),
					h("button", {
						type: "button", class: "win-button", disabled: preview.loading,
						onClick: () => emit("updateMapPreview", preview.path),
					}, "Update preview"),
					preview.image
						? h("img", { src: preview.image, alt: "Scene preview", style: { width: "100%", aspectRatio: "1", objectFit: "contain" } })
						: !preview.loading && preview.stats && h("button", {
							type: "button", class: "win-button", style: { width: "100%", aspectRatio: "1" },
							onClick: () => emit("captureFirstMapPreview", preview.path),
						}, "Capture first preview"),
					(preview.loading || preview.error) && h("p", { role: "status" }, preview.error ?? "Loading map properties..."),
				]);
			}
			const rows = JSON.parse(props.rows) as Row[];
			const liveFields = new Map(JSON.parse(props.liveFields) as [string, FLiveInspectorValue][]);
			const liveRows = rows.filter(row => liveFields.has(row.Declared));
			const catalog = JSON.parse(props.catalog) as FInspectorComponentChoice[];
			const categories = new Map<string, FInspectorComponentChoice[]>();
			const filter = query.value.trim().toLowerCase();
			for (const choice of catalog) {
				if (sourcePath.value && choice.Path !== sourcePath.value) continue;
				if (filterBy.value === "Engine" && choice.Path) continue;
				if ((filterBy.value === "Custom" || filterBy.value === "Source") && !choice.Path) continue;
				if (!`${choice.Category} ${choice.Name} ${choice.DisplayName ?? ""} ${choice.Path ?? ""}`.toLowerCase().includes(filter)) continue;
				const label = filterBy.value === "Source" ? choice.Path ?? choice.Category : choice.Category;
				const category = categories.get(label) ?? [];
				category.push(choice);
				categories.set(label, category);
			}
			const renderRow = (row: Row, shortAxis = false): VNode => {
				if (row.Kind === "choice") return h("label", { key: row.Declared, class: "editor-inspector__row" }, [
					h("span", row.Name),
					h("select", { class: "win-textbox", value: row.Text, disabled: !row.Editable,
						onChange: (event: Event) => EditRow(row, (event.target as HTMLSelectElement).value) },
					row.Choices?.map(({ Value, Label }) => h("option", { value: Value }, Label))),
				]);
				if (row.Kind === "mesh-preset") return h("label", { key: row.Declared, class: "editor-inspector__row" }, [
					h("span", row.Name),
					h("select", { class: "win-textbox", value: row.Text, onChange: (event: Event) => EditRow(row, (event.target as HTMLSelectElement).value) },
						[h("option", { value: "" }, "Current mesh"),
							...MapMeshPresets.map((preset) => h("option", { value: preset }, preset))]),
				]);
				if (row.Kind === "mesh-model" || row.Kind === "collision-shape") return h("div", {
					key: row.Declared, class: "editor-inspector__row",
					onDragover: (event: DragEvent) => {
						if (event.dataTransfer?.types.includes("application/x-cse-model")) event.preventDefault();
					},
					onDrop: (event: DragEvent) => {
						event.preventDefault();
						event.stopPropagation();
						const path = event.dataTransfer?.getData("application/x-cse-model");
						if (IsMapModelPath(path) && (JSON.parse(props.models) as string[]).includes(path)) EditRow(row, path);
					},
				}, [
					row.Kind === "collision-shape" ? h("label", [
						h("span", row.Name),
						h("select", { class: "win-textbox", value: row.Text,
							onChange: (event: Event) => EditRow(row, (event.target as HTMLSelectElement).value) },
						[h("option", { value: "" }, "Existing shape"),
							...MapMeshPresets.map((preset) => h("option", { value: preset }, preset)),
							...(row.Text.startsWith("Content/") ? [h("option", { value: row.Text }, row.Text.split("/").at(-1))] : [])]),
					]) : h("span", row.Name),
					h("button", { type: "button", class: "win-button", title: row.Text, onClick: () => { assetRow.value = row.Declared; } },
						row.Kind === "collision-shape" ? "Choose collision model…" : row.Text || "Choose model…"),
				]);
				if (row.Kind === "material-color") {
					const channels: unknown = JSON.parse(row.Text);
					const rgb = Array.isArray(channels) && channels.length === 3 && channels.every((value) => typeof value === "number" && value >= 0 && value <= 1) ? channels : [0.75, 0.78, 0.82];
					const color = "#" + rgb.map((value) => Math.round(value * 255).toString(16).padStart(2, "0")).join("");
					const open = colorRow.value === row.Declared;
					return h("div", { key: row.Declared }, [
						h("div", { class: "editor-inspector__row" }, [
							h("span", row.Name),
							h("button", { type: "button", class: "win-button", "aria-expanded": open,
								style: { borderInlineStart: `12px solid ${color}` },
								onClick: () => { if (open) colorRow.value = ""; else void OpenColor(row); },
							}, open ? "Close color picker" : "Choose color…"),
						]),
						open && h("section", { class: "editor-inspector__color", "aria-label": "Material color" },
							picker.value ? [h(picker.value, {
								modelValue: color, formatModel: "hex",
								onChange: (hex: string) => {
									if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
									EditRow(row, JSON.stringify([1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)));
								},
							})] : [h("p", { role: "status" }, pickerError.value || "Loading color picker…")]),
					]);
				}
				if (row.Kind === "reset") return h("div", { key: row.Declared, class: "editor-inspector__actions editor-inspector__transform-actions" }, [
					h("button", { type: "button", class: "win-button", onClick: resetTransform }, "Reset"),
					h("button", {
						type: "button", class: "win-button",
						disabled: !Object.keys(transformDraft.value).length,
						onClick: () => emit("applyTransform", JSON.stringify(transformDraft.value)),
					}, "Apply"),
				]);
				if (row.DictionaryMutable) return h("div", {
					key: row.Declared, class: "editor-inspector__row",
				}, [
					h("span", row.Name),
					h("form", { class: "editor-inspector__actions", onSubmit: (event: SubmitEvent) => {
						event.preventDefault();
						const key = new FormData(event.currentTarget as HTMLFormElement).get("key");
						if (typeof key === "string") {
							emit("addDictionaryEntry", JSON.stringify({ Declared: row.Declared, Key: key }));
						}
					} }, [
						h("input", { name: "key", class: "win-textbox", "aria-label": `Key for ${row.Name}`, placeholder: "Key" }),
						h("button", { type: "submit", class: "editor-inspector__remove" }, "Add key"),
					]),
				]);
				const transform = row.Declared.startsWith("Transform.");
				const number = Number(row.Text);
				const slider = row.Slider && row.Text.trim() && number >= row.Slider.Minimum
					&& number <= row.Slider.Maximum && (row.Slider.Type !== "System.Int32" || Number.isInteger(number))
					? row.Slider : undefined;
				return h("label", { key: row.Declared, class: "editor-inspector__row" }, [
					h("span", shortAxis ? row.Name.split(".").at(-1)?.toUpperCase() : row.Name),
					row.CreateObject || row.CreateCollection
						? h("button", {
							type: "button", class: "editor-inspector__remove",
							onClick: () => emit("edit", JSON.stringify({
								Declared: row.Declared, Text: row.CreateCollection === "list" ? "[]" : "{}",
							})),
						}, `Create ${row.CreateCollection ?? "object"}`)
						: row.Editable && row.Kind === "bool"
						? h("input", {
							type: "checkbox",
							checked: row.Text === "true",
							onChange: (event: Event) => emit("edit", JSON.stringify({
								Declared: row.Declared,
								Text: (event.target as HTMLInputElement).checked ? "true" : "false",
							})),
						})
						: row.Editable
						? h("span", { class: "editor-inspector__actions" }, [
						h("input", {
							class: "win-textbox",
								type: slider ? "range" : row.Kind === "number" ? "number" : undefined,
								min: slider?.Minimum,
								max: slider?.Maximum,
								step: slider?.Type === "System.Int32" ? 1 : row.Kind === "number" ? "any" : undefined,
								"aria-label": shortAxis ? row.Name : undefined,
								value: transformDraft.value[row.Declared] ?? row.Text,
								onInput: transform ? (event: Event) => {
									const value = (event.target as HTMLInputElement).value;
									if (value === row.Text) delete transformDraft.value[row.Declared];
									else transformDraft.value[row.Declared] = value;
								} : undefined,
								onKeydown: transform ? (event: KeyboardEvent) => {
									if (event.key !== "Enter" && event.key !== "Escape") return;
									event.preventDefault();
									event.stopPropagation();
									if (event.key === "Enter") CommitTransformField(row);
									else delete transformDraft.value[row.Declared];
								} : undefined,
								onBlur: transform ? (event: FocusEvent) => {
									if (event.relatedTarget instanceof Element && event.relatedTarget.closest(".editor-inspector__transform-actions")) return;
									CommitTransformField(row);
								} : undefined,
								onChange: transform ? undefined : (event: Event) => emit("edit", JSON.stringify({ Declared: row.Declared, Text: (event.target as HTMLInputElement).value })),
							}),
							row.Drop
								? h("button", {
									type: "button",
									class: "editor-inspector__remove",
									onClick: () => emit("drop", row.Declared),
								}, "Remove")
								: null,
						])
						: row.Append
							? h("button", {
								type: "button",
								class: "editor-inspector__remove",
								onClick: () => emit("append", row.Declared),
							}, "Add item")
							: h("span", row.Text),
					row.Kind === "bool" && row.Drop ? h("button", {
						type: "button", class: "editor-inspector__remove",
						onClick: () => emit("drop", row.Declared),
					}, "Remove") : null,
					row.DictionaryEntry && row.Editable ? h("button", {
						type: "button", class: "editor-inspector__remove", "aria-label": `Remove key ${row.Name}`,
						onClick: () => emit("removeDictionaryEntry", JSON.stringify({
							Declared: row.Declared.slice(0, row.Declared.lastIndexOf("/")), Key: row.Name,
						})),
					}, "Remove") : null,
					row.ListMovement ? h("span", { class: "editor-inspector__actions" }, [
						h("button", {
							type: "button", class: "win-button editor-inspector__move-item",
							"aria-label": `Move ${row.Name} up`, disabled: !row.ListMovement.Up,
							onClick: () => emit("moveListUp", row.Declared),
						}, "↑"),
						h("button", {
							type: "button", class: "win-button editor-inspector__move-item",
							"aria-label": `Move ${row.Name} down`, disabled: !row.ListMovement.Down,
							onClick: () => emit("moveListDown", row.Declared),
						}, "↓"),
					]) : null,
				]);
			};
			const groups: { key: string; title: string; rows: Row[]; removable?: boolean; icon?: string; subsystem?: EComponentSubsystem; }[] = [];
			const identity: Row[] = [];
			for (const row of rows) {
				if (row.Declared.startsWith("Entity.")) { identity.push(row); continue; }
				if (row.Removable || row.Kind === "component") {
					groups.push({ key: row.Declared, title: row.Name, rows: [], removable: row.Removable === true,
						icon: row.Icon ?? "extension", subsystem: row.Subsystem ?? "custom" });
					continue;
				}
				else if (groups.length === 0) groups.push({ key: "entity-transform", title: "Transform", rows: [], icon: "open_with", subsystem: "transform" });
				groups.at(-1)?.rows.push(row);
			}
			const renderGroup = (group: typeof groups[number]): VNode => {
				const fields: VNode[] = [];
				for (let index = 0; index < group.rows.length; index++) {
					const row = group.rows[index]!;
					const vector = /^Transform\.(Position|Rotation|Size|Scale)\/0$/.exec(row.Declared);
					if (group.key === "entity-transform" && vector) {
						const axes = group.rows.slice(index, index + 3);
						fields.push(h("div", { key: row.Declared, class: "editor-inspector__vector" }, [
							h("span", vector[1]),
							...axes.map((axis) => renderRow(axis, true)),
						]));
						index += 2;
					} else fields.push(renderRow(row));
				}
				const open = !collapsed.value.has(group.key);
				const fieldId = `${choicesId}-${encodeURIComponent(group.key)}`;
				return h("section", { key: group.key, class: "editor-inspector__group" }, [
					h("div", { class: "editor-inspector__header" }, [
						h("button", {
							type: "button", class: "editor-inspector__heading",
							"aria-expanded": fields.length ? open : undefined, "aria-controls": fields.length ? fieldId : undefined,
							disabled: !fields.length,
							onClick: () => { if (open) collapsed.value.add(group.key); else collapsed.value.delete(group.key); },
						}, [fields.length ? h("span", { class: "editor-inspector__chevron", "aria-hidden": "true" }) : null,
							h(WinIcon, { name: group.icon ?? "extension", subsystem: group.subsystem ?? "custom", size: "16px" }),
							h("span", group.title)]),
						group.removable ? h("button", {
							type: "button", class: "editor-inspector__remove-component",
							title: `Remove ${group.title}`, "aria-label": `Remove ${group.title}`,
							onClick: () => {
								addButton.value?.focus();
								emit("remove", group.key);
							},
						}) : null,
					]),
					fields.length ? h("div", { id: fieldId, class: ["editor-inspector__disclosure", open && "editor-inspector__disclosure--open"], inert: !open }, [
						h("div", { class: "editor-inspector__clip" }, [h("div", { class: "editor-inspector__fields" }, fields)]),
					]) : null,
				]);
			};
			const componentChoices = (large: boolean): (VNode | null)[] => [
				h("input", {
					type: "search", class: "win-textbox", "aria-label": "Search components", placeholder: "Search components…", value: query.value,
					onInput: (event: Event) => { query.value = (event.target as HTMLInputElement).value; },
					onKeydown: (event: KeyboardEvent) => {
						if (event.key !== "Enter") return;
						event.preventDefault();
						const first = categories.values().next().value?.[0];
						if (first) pick(first.Name);
					},
				}),
				large ? h("div", { class: "editor-inspector__dialog-filters", role: "group", "aria-label": "Component origin" }, origins.map((name) =>
					h("button", { type: "button", class: ["win-button", filterBy.value === name && "win-button--default"], "aria-pressed": filterBy.value === name, onClick: () => chooseFilter(name) }, name),
				)) : null,
				h("div", { class: ["editor-inspector__component-list", large ? filterSlide.value : ""] }, categories.size ? [...categories].map(([category, choices]) =>
					h("details", { key: category, open: true }, [h("summary", { class: "editor-inspector__category" }, category), ...choices.map((choice) =>
						h("button", {
							type: "button", class: "win-menu__item", key: choice.Name,
							"aria-label": choice.DisplayName ?? choice.Name,
							onClick: () => pick(choice.Name),
						}, [
							h(WinIcon, { name: choice.Icon ?? "extension", subsystem: choice.Subsystem ?? "custom", size: "16px" }),
							h("span", { class: "editor-inspector__component-label" }, choice.DisplayName ?? choice.Name),
						]),
					)]),
				) : [h("p", "No components found.")]),
			];
			return h("div", {
				class: "editor-inspector", "data-inspector-pane": "true",
				onContextmenu: (event: MouseEvent) => { if (rows.length) openContext(event); },
				onKeydown: (event: KeyboardEvent) => {
					if (rows.length && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) openContext(event);
					if (!(event.ctrlKey || event.metaKey) || event.altKey || !(event.target instanceof HTMLButtonElement)) return;
					if (event.code !== "KeyZ" && event.code !== "KeyY") return;
					event.preventDefault();
					event.stopPropagation();
					emit(event.code === "KeyY" || event.shiftKey ? "redo" : "undo");
				},
				onDragover: (event: DragEvent) => {
					if (rows.length && event.dataTransfer?.types.includes("application/x-cse-source")) event.preventDefault();
				},
				onDrop: (event: DragEvent) => {
					const path = event.dataTransfer?.getData("application/x-cse-source");
					if (!path || !rows.length) return;
					event.preventDefault();
					const choices = catalog.filter((entry) => entry.Path === path);
					if (choices.length === 1) pick(choices[0]!.Name);
					else if (choices.length > 1) openChoices(path);
				},
			}, [
				...rows.filter((row) => row.Declared === assetRow.value).map((row) => h(ContentModelDialog, {
					key: row.Declared,
					ResetLabel: row.Kind === "collision-shape" ? "Use existing shape" : "Use preset",
					onClose: () => { assetRow.value = ""; },
					onChoose: (path: string) => { EditRow(row, path); assetRow.value = ""; },
				})),
				...identity.map((row) => renderRow(row)),
				props.notice ? h("p", { role: "status", "data-inspector-notice": "", class: "editor-inspector__notice" }, props.notice) : null,
				...identity.filter(row => row.TransformAction).map(row => h("button", {
					key: "transform-presence", type: "button", class: "win-button", "data-transform-presence": row.TransformAction,
					onClick: () => { transformDraft.value = {}; emit("transformPresence", row.TransformAction === "add"); },
				}, /^ru(?:-|$)/i.test(navigator.language)
					? row.TransformAction === "add" ? "Добавить Transform" : "Удалить Transform"
					: row.TransformAction === "add" ? "Add Transform" : "Remove Transform")),
				...groups.map(renderGroup),
				liveRows.length ? h("section", { key: "live-fields", class: "editor-inspector__group", "aria-label": "Play values" }, [
					h("div", { class: "editor-inspector__heading" }, "Play values"),
					...liveRows.map(row => h("div", { key: row.Declared, class: "editor-inspector__row" }, [
						h("span", { title: row.Declared }, row.LiveField?.label ?? row.Name),
						RenderInspectorLiveValue(liveFields.get(row.Declared)!, row.LiveField?.label ?? row.Name),
					])),
				]) : null,
				h("div", {
					class: "editor-inspector__add",
					onKeydown: (event: KeyboardEvent) => {
						if (event.key !== "Escape" || !adding.value) return;
						event.stopPropagation();
						closeChoices(true);
					},
				}, [
					h("button", {
						ref: addButton, type: "button", class: "win-button editor-inspector__add-button",
						disabled: !rows.length || !catalog.length,
						"aria-expanded": adding.value, "aria-controls": choicesId,
						onClick: () => { if (adding.value) closeChoices(true); else openChoices(); },
					}, ComponentActionLabel() + "…"),
					context.value ? h(Teleport, { to: ".win-root" }, [h("div", {
						ref: contextMenu, role: "menu", class: "win-menu editor-scene-menu", style: context.value,
						onKeydown: (event: KeyboardEvent) => {
							if (event.key === "Escape") { event.stopPropagation(); closeChoices(true); }
						},
					}, [
						...(rows.length ? [
						h("button", { type: "button", role: "menuitem", class: "win-menu__item", disabled: !catalog.length, onClick: () => openChoices("", true) }, ComponentActionLabel() + "…"),
						...(rows.some(row => row.Kind === "reset") ? [h("button", { type: "button", role: "menuitem", class: "win-menu__item", onClick: () => { closeChoices(true); resetTransform(); } }, "Reset transform")] : []),
						] : []),
					])]) : null,
					h(Teleport, { to: ".win-root" }, [
						adding.value && !modal.value ? h("div", {
							ref: popup, id: choicesId, class: "win-menu editor-inspector__component-popup", style: position.value, "aria-label": ComponentActionLabel(),
							onKeydown: (event: KeyboardEvent) => {
								if (event.key !== "Escape") return;
								event.stopPropagation();
								closeChoices(true);
							},
						}, componentChoices(false)) : null,
						h(Transition, { name: "win-modal" }, { default: () => adding.value && modal.value ? h("div", { class: "win-dialog-host__modal" }, [
							h("section", {
								ref: popup, id: choicesId, class: "win-window editor-inspector__component-dialog", role: "dialog", "aria-modal": "true", "aria-label": ComponentActionLabel(),
								onKeydown: (event: KeyboardEvent) => {
									if (event.key !== "Escape") return;
									event.stopPropagation();
									closeChoices(true);
								},
							}, [
								h("header", { class: "win-window__titlebar" }, [
									h("span", { class: "win-window__title" }, ComponentActionLabel()),
									h("button", { type: "button", class: "win-window__button win-window__button--close", "aria-label": "Close", onClick: () => closeChoices(true) }),
								]),
								h("div", { class: "win-window__body" }, componentChoices(true)),
							]),
						]) : null }),
					]),
				]),
			]);
		};
	},
});

export default InspectorPane;
</script>

<style>
.editor-inspector { display: flex; flex-direction: column; gap: 8px; min-height: 100%; box-sizing: border-box; padding: 8px; container-type: inline-size; }
.editor-inspector__notice { margin: 0; padding: 8px; border: 1px solid var(--kit-line, var(--shadow, currentColor)); background: var(--kit-panel, var(--face)); color: var(--kit-ink, inherit); overflow-wrap: anywhere; }
.editor-inspector__row { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
.editor-inspector__color { margin-block-start: 8px; color: var(--kit-ink, inherit); }
.editor-inspector__color .q-color-picker { max-width: 100%; background: var(--kit-panel, var(--face)); color: inherit; --q-primary: var(--kit-accent, Highlight); }
.editor-inspector__color .q-field__native,
.editor-inspector__color .q-field__control,
.editor-inspector__color .q-tab { color: inherit; }
.editor-inspector__add-button { width: 100%; }
.editor-inspector__component-popup.win-menu { position: fixed; z-index: 3000; display: flex; flex-direction: column; gap: 4px; padding: 4px; box-sizing: border-box; }
.win-dialog-host__modal > .editor-inspector__component-dialog.win-window { position: relative; width: min(640px, calc(100vw - 32px)); height: min(560px, calc(100vh - 32px)); }
.editor-inspector__component-dialog .win-window__body { min-height: 0; overflow-x: hidden; gap: 8px; }
.editor-inspector__component-dialog .editor-inspector__component-list { flex: 1; min-height: 0; overflow-x: hidden; }
.editor-inspector__dialog-filters { display: flex; gap: 8px; flex-wrap: wrap; }
.editor-inspector__dialog-filters .win-button { min-width: 0; min-height: 28px; height: 28px; padding: 0 12px; }
.win-kit--classic.win-family--classic .editor-inspector__dialog-filters .win-button {
	min-width: 75px;
	min-height: 23px;
	height: 23px;
	padding: 0 12px;
	border: 0;
	border-radius: 0;
	background: var(--face);
	box-shadow: inset -1px -1px var(--dark), inset 1px 1px var(--hilight), inset -2px -2px var(--shadow), inset 2px 2px var(--light);
}
.win-kit--classic.win-family--classic .editor-inspector__dialog-filters .win-button:hover { background: var(--light); }
.win-kit--classic.win-family--classic .editor-inspector__dialog-filters .win-button:active,
.win-kit--classic.win-family--classic .editor-inspector__dialog-filters .win-button[aria-pressed="true"] {
	background: var(--face);
	box-shadow: inset 1px 1px var(--dark), inset -1px -1px var(--hilight), inset 2px 2px var(--shadow), inset -2px -2px var(--light);
}
.editor-inspector__component-list--next { animation: editor-filter-next 180ms ease; }
.editor-inspector__component-list--prev { animation: editor-filter-prev 180ms ease; }
@keyframes editor-filter-next { from { opacity: 0; transform: translateX(28px); } }
@keyframes editor-filter-prev { from { opacity: 0; transform: translateX(-28px); } }
.win-kit--classic .editor-inspector__component-list--next,
.win-kit--classic .editor-inspector__component-list--prev { animation-name: win-fade-in; }
.editor-inspector__component-popup .win-textbox, .editor-inspector__component-dialog .win-textbox { width: 100%; box-sizing: border-box; }
.editor-inspector__component-list { overflow-x: hidden; overflow-y: auto; }
.editor-inspector__category { display: flex; align-items: center; gap: 8px; font-weight: 600; padding: 4px 8px; list-style: none; cursor: pointer; user-select: none; border-radius: 4px; }
.editor-inspector__component-list summary.editor-inspector__category:hover,
.editor-inspector__component-list summary.editor-inspector__category:focus-visible { background: rgba(255, 255, 255, 0.14); }
.editor-inspector__category::-webkit-details-marker { display: none; }
.editor-inspector__category::before { content: ""; width: 7px; height: 7px; border: solid currentColor; border-width: 0 2px 2px 0; transform: rotate(45deg); }
.editor-inspector__component-list button.win-menu__item { display: flex; align-items: center; justify-content: flex-start; gap: 8px; min-width: 0; width: 100%; border: 0; background: transparent; color: inherit; font: inherit; text-align: start; }
.editor-inspector__component-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.editor-inspector__component-list button:hover, .editor-inspector__component-list button:focus-visible { background: var(--kit-field, var(--light)); }
.editor-inspector input, .editor-inspector select { width: 96px; color: var(--kit-ink, inherit); background: var(--kit-field, transparent); border: 1px solid var(--kit-line, currentColor); border-radius: 2px; font: inherit; padding: 2px 6px; }
.editor-inspector__actions { display: flex; align-items: center; gap: 8px; }
.editor-inspector__actions .editor-inspector__move-item { min-width: 28px; padding-inline: 5px; }
.editor-inspector__transform-actions { justify-content: flex-end; }
.editor-inspector__remove { appearance: none; border: 1px solid currentColor; background: transparent; color: inherit; font: inherit; cursor: default; padding: 2px 8px; }
.editor-inspector__group { min-width: 0; border-radius: 8px; padding: 8px; background: var(--kit-field); }
.editor-inspector__header { position: relative; }
.editor-inspector__header:has(.editor-inspector__remove-component) .editor-inspector__heading { padding-inline-end: 32px; }
.editor-inspector__heading { display: flex; width: 100%; align-items: center; gap: 8px; cursor: pointer; padding: 8px; border: 0; border-radius: 8px; color: inherit; background: var(--bb-hover, var(--kit-line)); font: inherit; font-weight: 600; text-align: start; }
.editor-inspector__heading:disabled { cursor: default; }
.editor-inspector__remove-component { position: absolute; inset-inline-end: 4px; inset-block: 0; margin-block: auto; width: 24px; height: 24px; border: 0; border-radius: inherit; background: transparent; color: inherit; cursor: pointer; }
.editor-inspector__remove-component:is(:hover, :focus-visible) { background: var(--kit-panel, var(--face)); }
.editor-inspector__remove-component::before,
.editor-inspector__remove-component::after { content: ""; position: absolute; inset: 0; margin: auto; width: 11px; height: 1px; background: currentColor; transform: rotate(45deg); }
.editor-inspector__remove-component::after { transform: rotate(-45deg); }
.editor-inspector__chevron { display: block; width: 7px; height: 7px; border: solid currentColor; border-width: 0 2px 2px 0; transform: rotate(-45deg); transition: transform 180ms ease; }
.editor-inspector__heading[aria-expanded="true"] .editor-inspector__chevron { transform: rotate(45deg); }
.editor-inspector__disclosure { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 180ms ease; }
.editor-inspector__disclosure--open { grid-template-rows: 1fr; }
.editor-inspector__clip { min-height: 0; overflow: hidden; }
.editor-inspector__disclosure--open .editor-inspector__clip { overflow: clip; overflow-clip-margin: 2px; }
@media (prefers-reduced-motion: reduce) {
	.editor-inspector__disclosure, .editor-inspector__chevron { transition: none; }
}
.editor-inspector__fields { display: grid; gap: 8px; padding: 8px 4px 0; }
.editor-inspector__fields input:not([type="checkbox"]), .editor-inspector__fields select { border-radius: 8px; padding: 4px 8px; }
.editor-inspector__vector { display: grid; grid-template-columns: minmax(64px, 1fr) repeat(3, minmax(0, 1fr)); gap: 4px; align-items: center; }
.editor-inspector__vector .editor-inspector__row > span:first-child { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.editor-inspector__vector .editor-inspector__actions, .editor-inspector__vector input { min-width: 0; width: 100%; box-sizing: border-box; }
@container (max-width: 240px) {
	.editor-inspector__vector { grid-template-columns: minmax(0, 1fr); }
	.editor-inspector__vector .editor-inspector__row { display: grid; grid-template-columns: 16px minmax(0, 1fr); }
	.editor-inspector__vector .editor-inspector__row > span:first-child { position: static; width: auto; height: auto; overflow: visible; clip-path: none; }
}
</style>
