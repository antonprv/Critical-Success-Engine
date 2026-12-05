<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type PropType } from "vue";
import type { IEditorCodeView } from "../../../Modules/Code/Source/MonacoSetup";

/** Monaco for the Code tab. It stays unmounted on every other page, including UI Designer. */
export default defineComponent({
	inheritAttrs: false,
	ui: { name: "Code surface", category: "Editor", size: [640, 400] },
	props: {
		active: { type: Boolean as PropType<boolean>, default: false, ui: "Active" },
		dark: { type: Boolean as PropType<boolean>, default: true, ui: "Dark" },
		path: { type: String, default: "", ui: "Path" },
		line: { type: String, default: "", ui: "Line" },
		text: { type: String, default: "", ui: "Text" },
		language: { type: String, default: "typescript", ui: "Language" },
	},
	emits: ["change"],
	setup(props) {
		const host = ref<HTMLElement>();
		const mounted = ref(false);
		let view: IEditorCodeView | null = null;

		async function Sync(): Promise<void> {
			if (!props.active) {
				view?.Dispose();
				view = null;
				mounted.value = false;
				return;
			}
			if (!host.value) return;
			try {
				if (!view) {
					const { MountCode } = await import("../../../Modules/Code/Source/MonacoSetup");
					view = MountCode(host.value, props.dark, props.text, props.language);
					mounted.value = true;
				}
				else {
					view.SetDark(props.dark);
					view.SetText(props.text, props.language);
				}
				const line = Number(props.line);
				if (Number.isInteger(line) && line > 0) view.Reveal(line);
			} catch {
				mounted.value = false;
			}
		}

		onMounted(() => void Sync());
		watch(() => [props.active, props.dark, props.text, props.language, props.line], () => void Sync());
		onBeforeUnmount(() => view?.Dispose());

		return () => h("div", {
			ref: host,
			"data-code-surface": "true",
			"data-code-path": props.path,
			"data-code-line": props.line,
			style: { display: props.active ? "block" : "none", width: "100%", height: "100%", position: "relative" },
		}, !mounted.value && props.text
			? [h("pre", { class: "editor-code__fallback", style: { margin: 0, padding: "16px", whiteSpace: "pre-wrap", height: "100%", overflow: "auto", boxSizing: "border-box" } }, props.text)]
			: []);
	},
});
</script>
