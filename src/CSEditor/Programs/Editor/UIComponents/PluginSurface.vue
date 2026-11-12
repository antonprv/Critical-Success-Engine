<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h } from "vue";

/** Text body for a plugin workspace tab. */
const PluginSurface = defineComponent({
	name: "PluginSurface",
	inheritAttrs: false,
	ui: { name: "Plugin surface", category: "Editor", size: [480, 240] },
	props: {
		text: { type: String, default: "", ui: "Text" },
	},
	setup(props) {
		return () => h("div", {
			class: "editor-plugin",
			"data-plugin-surface": "true",
		}, [
			h("p", { class: "editor-plugin__text" }, props.text || "No plugin is loaded."),
		]);
	},
});

export default PluginSurface;
</script>

<style>
.editor-plugin { display: flex; align-items: center; justify-content: center; height: 100%; padding: 24px; box-sizing: border-box; }
.editor-plugin__text { margin: 0; font: inherit; }
</style>
