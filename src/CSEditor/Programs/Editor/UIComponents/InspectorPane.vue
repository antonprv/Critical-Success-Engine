<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h } from "vue";

interface Row { Name: string; Declared: string; Editable: boolean; Text: string; }

/** Public Expose fields can be typed. Private fields are text only. */
const InspectorPane = defineComponent({
	name: "InspectorPane",
	inheritAttrs: false,
	ui: { name: "Inspector pane", category: "Editor", size: [260, 360] },
	props: {
		rows: { type: String, default: "[]", ui: "Rows" },
		catalog: { type: String, default: "[]", ui: "Catalog" },
	},
	emits: ["edit", "add"],
	setup(props, { emit }) {
		return () => {
			const rows = JSON.parse(props.rows) as Row[];
			const catalog = JSON.parse(props.catalog) as string[];
			return h("div", { class: "editor-inspector", "data-inspector-pane": "true" }, [
				...rows.map((row) => h("label", { class: "editor-inspector__row" }, [
					h("span", row.Name),
					row.Editable
						? h("input", {
							value: row.Text,
							onChange: (event: Event) => emit("edit", JSON.stringify({ Declared: row.Declared, Text: (event.target as HTMLInputElement).value })),
						})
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
.editor-inspector__row, .editor-inspector__add { display: flex; justify-content: space-between; gap: 8px; }
.editor-inspector input, .editor-inspector select { width: 96px; color: inherit; background: transparent; border: 1px solid currentColor; }
</style>
