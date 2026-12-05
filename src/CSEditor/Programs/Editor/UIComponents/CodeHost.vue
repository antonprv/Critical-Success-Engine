<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Component } from "vue";
import { CodeSession } from "../../../../CSEngine/Modules/Editor/UIDesigner/Source/Code/CodeSession";
import { CSProjectCodeHost } from "../../../Modules/ContentBrowser/Source/ProjectCodeHost";

/** The designer's code editor: a file list and Monaco, not an empty line number. */
export default defineComponent({
	name: "CodeHost",
	inheritAttrs: false,
	ui: { name: "Code host", category: "Editor", size: [640, 480] },
	props: {
		fontSize: { type: String, default: "14" },
		shown: { type: Boolean, default: false, ui: "Shown" },
		dark: { type: Boolean, default: true, ui: "Dark" },
		path: { type: String, default: "", ui: "Path" },
		line: { type: String, default: "", ui: "Line" },
		saveRequest: { type: String, default: "", ui: "Save request" },
	},
	emits: ["message", "dirty", "saved"],
	setup(props, { emit }) {
		const session = new CodeSession(new CSProjectCodeHost((path, text, expected) => {
			emit("saved", path, text, expected);
		}));
		watch(() => session.State.Tabs.some((tab) => tab.Changed), (dirty) => emit("dirty", dirty));
		const failed = ref("");
		const save = async (): Promise<void> => {
			if (!props.shown) return;
			failed.value = await session.Save();
			emit("message", failed.value);
		};
		watch(() => props.saveRequest, () => { void save(); });
		const keydown = (event: KeyboardEvent): void => {
			if (!props.shown || !(event.ctrlKey || event.metaKey) || event.code !== "KeyS") return;
			event.preventDefault();
			event.stopPropagation();
			void save();
		};
		watch(() => [props.path, props.line] as const, async ([path, line]) => {
			if (!path) return;
			const parsed = Number(line);
			failed.value = await session.Open(path, Number.isInteger(parsed) && parsed > 0 ? parsed : undefined) ?? "";
		}, { immediate: true });
		const view = shallowRef<Component | null>(null);
		onMounted(() => {
			window.addEventListener("keydown", keydown, true);
			if (import.meta.env.MODE === "test") return;
			void session.Refresh().catch(() => { failed.value = "The project files could not be read."; });
			void import("../../../../CSEngine/Modules/Editor/UIDesigner/Source/Code/WinCodeEditor.vue").then((mod) => {
				view.value = mod.default;
			}, () => { failed.value = "The code editor could not be loaded."; });
		});
		onBeforeUnmount(() => window.removeEventListener("keydown", keydown, true));
		return () => h("div", {
			class: "editor-code-host",
			"data-code-host": "true",
			"data-code-path": props.path,
			"data-code-line": props.line,
			"data-shown": props.shown ? "true" : "false",
			style: {
				display: "flex",
				flexDirection: "column",
				height: "100%",
				minHeight: "0",
				visibility: props.shown ? "visible" : "hidden",
				pointerEvents: props.shown ? "auto" : "none",
			},
		}, [view.value && props.shown ? h(view.value, { session, dark: props.dark, fontSize: Number(props.fontSize), onMessage: (message: string) => { failed.value = message; emit("message", message); } }) : null, failed.value ? h("p", { role: "status" }, failed.value) : null]);
	},
});
</script>

<style>
.editor-code-host { position: relative; overflow: hidden; background: var(--kit-field, transparent); }
.editor-code-host .win-code { flex: 1; min-height: 0; }
.editor-code-host > p { margin: 0; padding: 8px; }
</style>
