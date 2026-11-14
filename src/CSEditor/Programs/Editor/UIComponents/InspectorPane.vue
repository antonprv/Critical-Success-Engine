<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h } from "vue";

interface Row { Name: string; Declared: string; Editable: boolean; Text: string; Removable?: boolean; Append?: boolean; Drop?: boolean; Kind?: "bool" | "reset"; }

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
			return h("div", { class: "editor-inspector", "data-inspector-pane": "true" }, [
				...rows.map((row) => h("label", { class: "editor-inspector__row" }, [
					h("span", row.Name),
					row.Kind === "reset"
						? h("button", { type: "button", onClick: () => emit("reset") }, "Reset")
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
				])),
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
</style>
