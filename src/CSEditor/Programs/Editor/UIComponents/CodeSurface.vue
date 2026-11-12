<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type PropType } from "vue";

interface CodeView { SetDark(dark: boolean): void; Dispose(): void; }

/** Monaco for the Code tab. It stays unmounted on every other page, including UI Designer. */
export default defineComponent({
	inheritAttrs: false,
	ui: { name: "Code surface", category: "Editor", size: [640, 400] },
	props: {
		active: { type: Boolean as PropType<boolean>, default: false, ui: "Active" },
		dark: { type: Boolean as PropType<boolean>, default: true, ui: "Dark" },
	},
	emits: ["change"],
	setup(props) {
		const host = ref<HTMLElement>();
		let view: CodeView | null = null;

		async function Sync(): Promise<void> {
			if (!props.active) {
				view?.Dispose();
				view = null;
				return;
			}
			if (!host.value) return;
			if (!view) {
				const { MountCode } = await import("../../../Modules/Code/Source/MonacoSetup");
				view = MountCode(host.value, props.dark);
			}
			else view.SetDark(props.dark);
		}

		onMounted(() => void Sync());
		watch(() => [props.active, props.dark], () => void Sync());
		onBeforeUnmount(() => view?.Dispose());

		return () => h("div", {
			ref: host,
			"data-code-surface": "true",
			style: { display: props.active ? "block" : "none", width: "100%", height: "100%" },
		});
	},
});
</script>
