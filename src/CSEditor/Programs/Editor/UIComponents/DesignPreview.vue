<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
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
	},
	setup(props) {
		return () => h("div", { class: "editor-design", "data-design-preview": "true" }, [
			h("div", { class: "editor-design__title" }, props.title || "UI Designer"),
			h("div", props.path),
			...(JSON.parse(props.widgets) as string[]).map((name) => h("div", name)),
		]);
	},
});

export default DesignPreview;
</script>

<style>
.editor-design { display: flex; flex-direction: column; gap: 8px; padding: 16px; }
.editor-design__title { font-weight: 600; }
</style>
