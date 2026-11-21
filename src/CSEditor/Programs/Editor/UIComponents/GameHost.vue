<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h } from "vue";

/** Owns one isolated game document until its address is cleared. */
export default defineComponent({
	name: "GameHost",
	inheritAttrs: false,
	ui: { name: "Game preview", category: "Editor", size: [640, 360] },
	props: {
		url: { type: String, default: "" },
		active: { type: Boolean, default: false },
	},
	setup(props) {
		return () => {
			let address: URL;
			try { address = new URL(props.url); } catch { return null; }
			if (address.protocol !== "http:" || address.hostname !== "127.0.0.1" || address.username || address.password) return null;
			return h("iframe", {
				title: "Game preview",
				src: address.href,
				allow: "cross-origin-isolated; fullscreen; gamepad",
				credentialless: "",
				"data-game-preview": "",
				style: { display: props.active ? "block" : "none", width: "100%", height: "100%", border: "0" },
			});
		};
	},
});
</script>
