<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { EditorView, ViewportMark } from "../../../Modules/SceneEdit/Source/EditorViewport";

/** The Scene tab's CSRender canvas. The schematic map stays beside it. */
const ViewportHost = defineComponent({
	name: "ViewportHost",
	inheritAttrs: false,
	ui: { name: "Viewport", category: "Editor", size: [640, 360] },
	props: {
		active: { type: Boolean, default: true, ui: "Active" },
		marks: { type: String, default: "[]", ui: "Marks" },
		tool: { type: String, default: "move", ui: "Tool" },
		space: { type: String, default: "world", ui: "Space" },
	},
	setup(props) {
		const note = ref("");
		const canvas = ref<HTMLCanvasElement | null>(null);
		let generation = 0;
		let cancel = { cancelled: false };
		let view: EditorView | null = null;
		const marks = (): ViewportMark[] => {
			try { return JSON.parse(props.marks) as ViewportMark[]; }
			catch { return []; }
		};
		const close = (): void => {
			generation += 1;
			cancel.cancelled = true;
			view?.Stop();
			view = null;
		};
		const open = (): void => {
			close();
			if (!props.active) {
				note.value = "";
				return;
			}
			const node = canvas.value;
			if (!node) return;
			const token = generation;
			cancel = { cancelled: false };
			const mine = cancel;
			note.value = "";
			void import("../../../Modules/SceneEdit/Source/EditorViewport").then(async ({ MountEditorViewport }) => {
				try {
					const next = await MountEditorViewport(node, marks(), undefined, mine);
					if (token !== generation || mine.cancelled) {
						next.Stop();
						return;
					}
					view = next;
					view.Sync(marks());
				} catch {
					if (token === generation) note.value = "Viewport did not start.";
				}
			}, () => {
				if (token === generation) note.value = "Viewport did not start.";
			});
		};
		onMounted(() => open());
		watch(() => props.active, () => open());
		watch(() => props.marks, () => view?.Sync(marks()));
		onBeforeUnmount(() => close());
		const proxy = marks().some((mark) => !mark.Size);
		return () => h("div", { class: "editor-viewport", "data-viewport-host": "true" }, [
			h("canvas", {
				class: "editor-viewport__canvas",
				"data-editor-viewport": "true",
				"data-tool": props.tool,
				"data-space": props.space,
				tabindex: 0,
				"aria-label": "Scene view",
				ref: canvas,
			}),
			props.active && proxy ? h("p", { class: "editor-viewport__proxy" }, "Placeholder shapes") : null,
			note.value ? h("p", { class: "editor-viewport__note" }, note.value) : null,
		]);
	},
});

export default ViewportHost;
</script>

<style>
.editor-viewport { position: relative; width: 100%; height: 100%; min-height: 0; }
.editor-viewport__canvas { width: 100%; height: 100%; display: block; }
.editor-viewport__proxy { position: absolute; left: 8px; top: 8px; margin: 0; }
.editor-viewport__note { position: absolute; left: 8px; bottom: 8px; margin: 0; }
</style>
