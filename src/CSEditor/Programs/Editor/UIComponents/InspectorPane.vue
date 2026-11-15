<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, type VNode } from "vue";

interface Row { Name: string; Declared: string; Editable: boolean; Text: string; Removable?: boolean; Append?: boolean; Drop?: boolean; Kind?: "bool" | "reset" | "component"; }

/** Public Expose fields can be typed. Private fields are text only. Component headers can be removed. */
const InspectorPane = defineComponent({
	name: "InspectorPane",
	inheritAttrs: false,
	ui: { name: "Inspector pane", category: "Editor", size: [260, 360] },
	props: {
		rows: { type: String, default: "[]", ui: "Rows" },
		catalog: { type: String, default: "[]", ui: "Catalog" },
	},
	emits: ["edit", "add", "remove", "append", "drop", "reset"],
	setup(props, { emit }) {
		return () => {
			const rows = JSON.parse(props.rows) as Row[];
			const catalog = JSON.parse(props.catalog) as string[];
			const renderRow = (row: Row): VNode => h("label", { key: row.Declared, class: "editor-inspector__row" }, [
					h("span", row.Name),
					row.Kind === "reset"
						? h("button", { type: "button", class: "win-button", onClick: () => emit("reset") }, "Reset")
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
								value: row.Text,
								onChange: (event: Event) => emit("edit", JSON.stringify({ Declared: row.Declared, Text: (event.target as HTMLInputElement).value })),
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
							: row.Removable
							? h("span", { class: "editor-inspector__actions" }, [
								h("span", row.Text),
								h("button", {
									type: "button",
									class: "editor-inspector__remove",
									onClick: () => emit("remove", row.Declared),
								}, "Remove"),
							])
							: h("span", row.Text),
				]);
			const groups: { key: string; title: string; rows: Row[]; }[] = [];
			const identity: Row[] = [];
			for (const row of rows) {
				if (row.Declared.startsWith("Entity.")) { identity.push(row); continue; }
				if (row.Removable || row.Kind === "component") groups.push({ key: row.Declared, title: row.Name, rows: [] });
				else if (groups.length === 0) groups.push({ key: "entity-transform", title: "Transform", rows: [] });
				if (row.Kind === "component") continue;
				groups.at(-1)?.rows.push(row);
			}
			const renderGroup = (group: typeof groups[number]): VNode => {
				const fields: VNode[] = [];
				for (let index = 0; index < group.rows.length; index++) {
					const row = group.rows[index]!;
					const vector = /^Transform\.(Position|Rotation|Size)\/0$/.exec(row.Declared);
					if (group.key === "entity-transform" && vector) {
						const axes = group.rows.slice(index, index + 3);
						fields.push(h("div", { key: row.Declared, class: "editor-inspector__vector" }, [
							h("span", vector[1] === "Rotation" ? "Rotation (°)" : vector[1]),
							...axes.map(renderRow),
						]));
						index += 2;
					} else fields.push(renderRow(row));
				}
				return h("details", { key: group.key, class: "editor-inspector__group", open: true }, [
					h("summary", group.title),
					h("div", { class: "editor-inspector__fields" }, fields),
				]);
			};
			return h("div", { class: "editor-inspector", "data-inspector-pane": "true" }, [
				...identity.map(renderRow),
				...groups.map(renderGroup),
				h("label", { class: "editor-inspector__add" }, [
					"Add component",
					h("select", {
						onChange: (event: Event) => {
							const name = (event.target as HTMLSelectElement).value;
							if (!name) return;
							emit("add", name);
							(event.target as HTMLSelectElement).value = "";
						},
					}, [
						h("option", { value: "" }, ""),
						...catalog.map((name) => h("option", { value: name }, name)),
					]),
				]),
			]);
		};
	},
});

export default InspectorPane;
</script>

<style>
.editor-inspector { display: flex; flex-direction: column; gap: 8px; padding: 8px; }
.editor-inspector__row, .editor-inspector__add { display: flex; justify-content: space-between; gap: 8px; align-items: center; }
.editor-inspector input, .editor-inspector select { width: 96px; color: var(--kit-ink, inherit); background: var(--kit-field, transparent); border: 1px solid var(--kit-line, currentColor); border-radius: 2px; font: inherit; padding: 2px 6px; }
.editor-inspector__actions { display: flex; align-items: center; gap: 8px; }
.editor-inspector__remove { appearance: none; border: 1px solid currentColor; background: transparent; color: inherit; font: inherit; cursor: default; padding: 2px 8px; }
.editor-inspector__group { min-width: 0; border-radius: 8px; padding: 8px; background: var(--kit-field); }
.editor-inspector__group summary { cursor: pointer; padding: 8px; border-radius: 8px; background: var(--bb-hover, var(--kit-line)); font-weight: 600; }
.editor-inspector__fields { display: grid; gap: 8px; padding: 8px 4px 0; }
.editor-inspector__fields input:not([type="checkbox"]), .editor-inspector__fields select { border-radius: 8px; padding: 4px 8px; }
.editor-inspector__vector { display: grid; grid-template-columns: minmax(64px, 1fr) repeat(3, minmax(0, 1fr)); gap: 4px; align-items: center; }
.editor-inspector__vector .editor-inspector__row > span:first-child { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.editor-inspector__vector .editor-inspector__actions, .editor-inspector__vector input { min-width: 0; width: 100%; box-sizing: border-box; }
</style>
