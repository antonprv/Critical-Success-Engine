<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed } from "vue";
import type { CSWidgetRegistry } from "@cse/ui";
import type { CSDesignerController } from "./DesignerController";
import { GenerateGraphScript } from "./GraphCodegen";
import WinNodeEditor from "./WinNodeEditor.vue";

const props = defineProps<{
	designer: CSDesignerController;
	widgets: CSWidgetRegistry;
	showGeneratedCode: boolean;
}>();
const generatedCode = computed(() => GenerateGraphScript(props.designer.Layout));
</script>

<template>
	<div class="win-designer__nodes">
		<WinNodeEditor :designer="designer" :widgets="widgets" />
		<pre v-if="showGeneratedCode" class="win-designer__code">{{ generatedCode }}</pre>
	</div>
</template>

<style scoped>
.win-designer__nodes { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
.win-designer__nodes:has(.win-designer__code) { grid-template-columns: minmax(0, 1fr) minmax(260px, 38%); }
.win-designer__nodes > * { min-height: 0; min-width: 0; }
.win-designer__code { margin: 0; padding: 10px; overflow: auto; border-left: 1px solid var(--d-line); background: var(--d-field); color: var(--d-ink); font: 12px/1.5 "Cascadia Code", Consolas, "Lucida Console", monospace; white-space: pre; tab-size: 4; user-select: text; }
</style>
