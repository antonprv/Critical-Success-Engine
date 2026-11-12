<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h } from "vue";

/** Content lists assets. Source lists scripts. A UI document opens the designer. */
const BrowserList = defineComponent({
	name: "BrowserList",
	inheritAttrs: false,
	ui: { name: "Browser list", category: "Editor", size: [320, 180] },
	props: {
		mode: { type: String, default: "content", ui: "Mode" },
		content: { type: String, default: "[]", ui: "Content" },
		source: { type: String, default: "[]", ui: "Source" },
	},
	emits: ["open"],
	setup(props, { emit }) {
		return () => {
			const paths = JSON.parse(props.mode === "source" ? props.source : props.content) as string[];
			return h("div", { class: "editor-browser", "data-browser-list": "true" }, paths.map((path) => h("button", {
				type: "button",
				class: "editor-browser__path",
				draggable: true,
				onDragstart: (event: DragEvent) => event.dataTransfer?.setData("text/plain", path),
				onDblclick: () => emit("open", path),
			}, path)));
		};
	},
});

export default BrowserList;
</script>

<style>
.editor-browser { display: flex; flex-direction: column; align-items: stretch; gap: 4px; padding: 8px 8px 36px; }
.editor-browser__path { appearance: none; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: default; }
</style>
