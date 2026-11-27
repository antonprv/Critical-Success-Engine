<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h } from "vue";
import { CSTabsController, UseControl, WinTabs } from "@cse/ui";
export default defineComponent({
	name: "PreferencesTabs", ui: { name: "Preferences tabs", category: "Editor", size: [600, 40] },
	emits: ["change"],
	setup(_props, { emit }) {
		const tabs = UseControl(new CSTabsController({ Tabs: ["General", "Input", "Plugins"].map((label) => ({ Id: label, Label: label })), SelectedId: "General" }));
		return () => h(WinTabs, { controller: tabs, class: "preferences-tabs", onChange: (id: string) => emit("change", id) });
	},
});
</script>
<style>.preferences-tabs .win-tabs__page { display: none; } .preferences-tabs .win-tab { min-height: 32px; }</style>
