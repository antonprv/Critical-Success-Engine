<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { CreateNode, NewLayout, UiDocument, WinLayoutView, type PropValue, type WidgetRegistry } from "@cse/ui";
const parents: Record<string, { Type: string; Props?: Record<string, PropValue>; Child?: Record<string, PropValue>; Slot?: string; }> = {
	"q-tab": { Type: "q-tabs", Props: { "model-value": "one" }, Child: { name: "one", label: "Tab" } },
	"q-step": { Type: "q-stepper", Props: { "model-value": 1 }, Child: { name: 1, title: "Step" } },
	"q-timeline-entry": { Type: "q-timeline", Child: { title: "Entry", subtitle: "Today" } },
	"q-uploader-add-trigger": { Type: "q-uploader", Slot: "header" },
};
const props = defineProps<{ type: string; widgets: WidgetRegistry; }>();
const host = ref<HTMLElement | null>(null);
const visible = ref(false);
const width = ref(112);
const height = ref(64);
let resize: ResizeObserver | undefined;
let observer: IntersectionObserver | undefined;
const definition = computed(() => props.widgets.Get(props.type)!);
const document = computed(() => {
	if (!visible.value) return null;
	const layout = NewLayout("Preview");
	const node = CreateNode(props.type, "Widget", 0, 0, props.widgets);
	const parent = parents[props.type];
	if (parent) {
		const holder = CreateNode(parent.Type, "Parent", 0, 0, props.widgets);
		Object.assign(holder.Props, parent.Props);
		Object.assign(node.Props, parent.Child);
		if (parent.Slot) node.Slot = parent.Slot;
		holder.Children = [node];
		layout.Root.Children!.push(holder);
	} else layout.Root.Children!.push(node);
	return new UiDocument(layout, { Widgets: props.widgets });
});
watch(document, (_next, previous) => previous?.Dispose());
onMounted(() => {
	if (typeof ResizeObserver !== "undefined") {
		resize = new ResizeObserver(() => { width.value = host.value!.clientWidth; height.value = host.value!.clientHeight; });
		resize.observe(host.value!);
	}
	if (typeof IntersectionObserver === "undefined") return;
	observer = new IntersectionObserver((entries) => { visible.value = entries.some((entry) => entry.isIntersecting); }, { rootMargin: "64px" });
	observer.observe(host.value!);
});
onBeforeUnmount(() => { observer?.disconnect(); resize?.disconnect(); document.value?.Dispose(); });
</script>
<template>
	<span ref="host" class="palette-preview" aria-hidden="true" inert>
		<WinLayoutView v-if="document" :document="document" :width="definition.Size[0]" :height="definition.Size[1]" :style="{ transform: `scale(${Math.min(width / definition.Size[0], height / definition.Size[1], 1)})` }" />
	</span>
</template>
<style scoped>
.palette-preview { display: block; width: 100%; height: min(96px, calc(var(--panel-tile, 128px) * 0.5)); overflow: hidden; pointer-events: none; }
.palette-preview :deep(.win-layout) { transform-origin: top left; pointer-events: none; }
</style>
