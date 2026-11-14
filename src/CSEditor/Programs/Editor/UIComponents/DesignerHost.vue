<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onMounted, ref, shallowRef, type Component } from "vue";

/** The real UI Designer, loaded with the editor and only hidden afterwards. */
export default defineComponent({
	name: "DesignerHost",
	inheritAttrs: false,
	ui: { name: "Designer host", category: "Editor", size: [640, 480] },
	props: {
		shown: { type: Boolean, default: false, ui: "Shown" },
	},
	setup(props) {
		const view = shallowRef<Component | null>(null);
		const failed = ref("");
		onMounted(() => {
			if (import.meta.env.MODE === "test") return;
			void import("../../../../CSEngine/Modules/Editor/UIDesigner/Source/WinDesigner.vue").then((mod) => {
				view.value = mod.default;
			}, () => { failed.value = "UI Designer did not load."; });
		});
		return () => h("div", {
			class: "editor-designer-host",
			"data-designer-host": "true",
			"data-shown": props.shown ? "true" : "false",
			style: {
				height: "100%",
				minHeight: "0",
				visibility: props.shown ? "visible" : "hidden",
				pointerEvents: props.shown ? "auto" : "none",
			},
		}, [
			view.value ? h(view.value) : null,
			failed.value ? h("p", failed.value) : null,
		]);
	},
});
</script>

<style>
.editor-designer-host { position: relative; overflow: hidden; }
.editor-designer-host :deep(.win-native-frame) { position: relative; width: 100%; height: 100%; min-height: 0; }
</style>
