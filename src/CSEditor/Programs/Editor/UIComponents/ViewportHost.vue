<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onBeforeUnmount, onMounted, ref } from "vue";

/** The Scene tab's CSRender canvas. The schematic map stays beside it. */
const ViewportHost = defineComponent({
	name: "ViewportHost",
	inheritAttrs: false,
	ui: { name: "Viewport", category: "Editor", size: [640, 360] },
	props: {
		active: { type: Boolean, default: true, ui: "Active" },
	},
	setup(props) {
		const note = ref("");
		const canvas = ref<HTMLCanvasElement | null>(null);
		let stop: (() => void) | null = null;
		onMounted(() => {
			const node = canvas.value;
			let gl: WebGL2RenderingContext | null = null;
			try { gl = node?.getContext("webgl2") ?? null; }
			catch { gl = null; }
			if (!props.active || !node || !gl) {
				note.value = "Viewport needs WebGL2.";
				return;
			}
			void import("../../../Modules/SceneEdit/Source/EditorViewport").then(async ({ MountEditorViewport }) => {
				try {
					const view = await MountEditorViewport(node);
					stop = () => view.Stop();
					note.value = "";
				} catch {
					note.value = "Viewport did not start.";
				}
			}, () => {
				note.value = "Viewport did not start.";
			});
		});
		onBeforeUnmount(() => stop?.());
		return () => h("div", { class: "editor-viewport", "data-viewport-host": "true" }, [
			h("canvas", { class: "editor-viewport__canvas", "data-editor-viewport": "true", ref: canvas }),
			note.value ? h("p", { class: "editor-viewport__note" }, note.value) : null,
		]);
	},
});

export default ViewportHost;
</script>

<style>
.editor-viewport { position: relative; width: 100%; height: 160px; }
.editor-viewport__canvas { width: 100%; height: 100%; display: block; }
.editor-viewport__note { position: absolute; left: 8px; bottom: 8px; margin: 0; }
</style>
