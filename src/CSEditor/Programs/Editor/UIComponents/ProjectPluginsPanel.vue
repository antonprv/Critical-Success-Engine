<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { computed, defineComponent } from "vue";
import type { FPluginPreference } from "../Source/ProjectPlugins";
import PreferenceToggle from "./PreferenceToggle.vue";
export default defineComponent({
	name: "ProjectPluginsPanel", inheritAttrs: false,
	ui: { name: "Project plugins", category: "Editor", size: [900, 400] },
	components: { PreferenceToggle },
	props: { value: { type: String, default: "[]", ui: "Installed plugins" }, busy: { type: Boolean, default: false }, ready: { type: Boolean, default: false } },
	emits: ["toggle"],
	setup(props) { return { plugins: computed(() => JSON.parse(props.value) as FPluginPreference[]) }; },
});
</script>
<template>
	<section class="project-plugins-panel" aria-label="Installed plugins" :aria-busy="busy || !ready">
		<h2>Installed Plugins</h2>
		<div class="win-listview project-plugins-panel__table" role="table" aria-label="Installed plugins">
			<div class="win-listview__header" role="row">
				<span class="win-listview__cell" role="columnheader">Enabled</span><span class="win-listview__cell" role="columnheader">Name</span><span class="win-listview__cell" role="columnheader">Version</span><span class="win-listview__cell" role="columnheader">Author</span>
			</div>
			<div v-for="plugin in plugins" :key="plugin.Id" class="win-listview__row" role="row" :data-plugin="plugin.Id">
				<span class="win-listview__cell" role="cell"><PreferenceToggle :checked="plugin.Enabled" label="On" :aria-label="`Enable ${plugin.Label}`" :disabled="busy || !ready" @change="$emit('toggle', JSON.stringify({ Id: plugin.Id, Enabled: $event }))" /></span>
				<span class="win-listview__cell" role="cell">{{ plugin.Label }}</span><span class="win-listview__cell" role="cell">{{ plugin.Version }}</span><span class="win-listview__cell" role="cell">{{ plugin.Author }}</span>
			</div>
		</div>
		<p>Enable or disable plugins immediately. The project stays open.</p>
		<p v-if="busy" role="status">Applying plugin change…</p>
	</section>
</template>
<style>
.project-plugins-panel { height: 100%; overflow: auto; }
.project-plugins-panel h2 { margin: 8px 0 16px; font-size: inherit; }
.project-plugins-panel__table .win-listview__header, .project-plugins-panel__table .win-listview__row { display: grid; grid-template-columns: 128px minmax(160px, 1fr) 128px minmax(128px, 240px); }
.project-plugins-panel__table .win-listview__cell { padding: 8px 16px; overflow: hidden; text-overflow: ellipsis; }
.project-plugins-panel__table .win-listview__header { font-weight: 600; }
.project-plugins-panel p { margin: 16px 0; }
</style>
