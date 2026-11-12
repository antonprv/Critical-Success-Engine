<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { BuiltInWidgets, ParseLayout, UiDocument, WinLayoutView } from "@cse/ui";
import { defineComponent, h } from "vue";

/** The UI document opened in the designer workspace. It has no second code editor. */
const DesignPreview = defineComponent({
	name: "DesignPreview",
	inheritAttrs: false,
	ui: { name: "Design preview", category: "Editor", size: [640, 360] },
	props: {
		path: { type: String, default: "", ui: "Path" },
		title: { type: String, default: "", ui: "Title" },
		widgets: { type: String, default: "[]", ui: "Widgets" },
		layout: { type: String, default: "", ui: "Layout" },
	},
	setup(props) {
		let cached = "";
		let document: UiDocument | null = null;
		const current = (): UiDocument | null => {
			if (props.layout === cached) return document;
			cached = props.layout;
			try {
				document = props.layout ? new UiDocument(ParseLayout(props.layout, BuiltInWidgets)) : null;
			} catch {
				document = null;
			}
			return document;
		};
		return () => {
			const view = current();
			return h("div", { class: "editor-design", "data-design-preview": "true" }, [
				h("div", { class: "editor-design__title" }, props.title || "UI Designer"),
				h("div", props.path),
				...(JSON.parse(props.widgets) as string[]).map((name) => h("div", name)),
				view ? h("div", { class: "editor-design__layout" }, [
					h(WinLayoutView, { document: view, design: true, width: view.Layout.Root.Width, height: view.Layout.Root.Height }),
				]) : null,
			]);
		};
	},
});

export default DesignPreview;
</script>

<style>
.editor-design { display: flex; flex-direction: column; gap: 8px; height: 100%; padding: 16px; box-sizing: border-box; }
.editor-design__title { font-weight: 600; }
.editor-design__layout { flex: 1; min-height: 0; overflow: auto; }
</style>
