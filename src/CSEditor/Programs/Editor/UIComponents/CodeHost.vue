<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onMounted, shallowRef, type Component } from "vue";
import { CodeSession, type CodeHost as CodeFiles } from "../../../../CSEngine/Modules/Editor/UIDesigner/Source/Code/CodeSession";

const files: CodeFiles = {
	async Files(): Promise<string[]> {
		const response = await fetch("/cse-project.json");
		if (!response.ok) return [];
		const body = await response.json() as { Source?: unknown; };
		return Array.isArray(body.Source) ? body.Source.filter((path): path is string => typeof path === "string") : [];
	},
	async Read(path: string): Promise<string> {
		const response = await fetch(`/cse-text?path=${encodeURIComponent(path)}`);
		if (!response.ok) throw new Error(`There is no ${path}`);
		return response.text();
	},
	async Write(): Promise<void> {
		throw new Error("Saving from the Code tab is not connected.");
	},
};

/** The designer's code editor: a file list and Monaco, not an empty line number. */
export default defineComponent({
	name: "CodeHost",
	inheritAttrs: false,
	ui: { name: "Code host", category: "Editor", size: [640, 480] },
	props: {
		shown: { type: Boolean, default: false, ui: "Shown" },
	},
	setup(props) {
		const session = new CodeSession(files);
		const view = shallowRef<Component | null>(null);
		onMounted(() => {
			if (import.meta.env.MODE === "test") return;
			void session.Refresh();
			void import("../../../../CSEngine/Modules/Editor/UIDesigner/Source/Code/WinCodeEditor.vue").then((mod) => {
				view.value = mod.default;
			});
		});
		return () => h("div", {
			class: "editor-code-host",
			"data-code-host": "true",
			"data-shown": props.shown ? "true" : "false",
			style: {
				height: "100%",
				minHeight: "0",
				visibility: props.shown ? "visible" : "hidden",
				pointerEvents: props.shown ? "auto" : "none",
			},
		}, view.value ? [h(view.value, { session })] : []);
	},
});
</script>

<style>
.editor-code-host { position: relative; overflow: hidden; background: var(--kit-field, transparent); }
.editor-code-host :deep(.win-code) { height: 100%; }
</style>
