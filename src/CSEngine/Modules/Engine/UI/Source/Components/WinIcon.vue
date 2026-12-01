<script setup lang="ts">
import type { EComponentSubsystem } from "@cse/core/Engine/Core/ComponentPresentation";
import "../Quasar/Fonts/MaterialIcons/MaterialIcons.css";

const props = withDefaults(defineProps<{
	name: string;
	subsystem?: EComponentSubsystem;
	size?: string | number;
}>(), {
	subsystem: "custom",
	size: "18px",
});
</script>

<template>
	<span
		class="win-icon material-icons"
		:style="{ fontSize: typeof props.size === 'number' ? `${props.size}px` : props.size }"
		:data-icon="props.name"
		:data-subsystem="props.subsystem"
		aria-hidden="true"
	>{{ props.name }}</span>
</template>

<style scoped>
.win-icon {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	flex: 0 0 auto;
	line-height: 1;
	user-select: none;
	--cse-subsystem-ink: var(--kit-ink, var(--text, currentColor));
	--cse-subsystem-muted: var(--kit-muted, var(--shadow, var(--cse-subsystem-ink)));
	--cse-subsystem-transform: var(--cse-subsystem-muted);
	--cse-subsystem-render: color-mix(in srgb, var(--cse-subsystem-ink) 32%, #2563eb);
	--cse-subsystem-lighting: color-mix(in srgb, var(--cse-subsystem-ink) 32%, #d69e2e);
	--cse-subsystem-physics: color-mix(in srgb, var(--cse-subsystem-ink) 32%, #ea580c);
	--cse-subsystem-animation: color-mix(in srgb, var(--cse-subsystem-ink) 32%, #7c3aed);
	--cse-subsystem-audio: color-mix(in srgb, var(--cse-subsystem-ink) 32%, #16a34a);
	--cse-subsystem-ui: color-mix(in srgb, var(--cse-subsystem-ink) 32%, #db2777);
	--cse-subsystem-gameplay: color-mix(in srgb, var(--cse-subsystem-ink) 32%, #0891b2);
	--cse-subsystem-custom: var(--cse-subsystem-muted);
}
.win-icon[data-subsystem="transform"] { color: var(--cse-subsystem-transform); }
.win-icon[data-subsystem="render"] { color: var(--cse-subsystem-render); }
.win-icon[data-subsystem="lighting"] { color: var(--cse-subsystem-lighting); }
.win-icon[data-subsystem="physics"] { color: var(--cse-subsystem-physics); }
.win-icon[data-subsystem="animation"] { color: var(--cse-subsystem-animation); }
.win-icon[data-subsystem="audio"] { color: var(--cse-subsystem-audio); }
.win-icon[data-subsystem="ui"] { color: var(--cse-subsystem-ui); }
.win-icon[data-subsystem="gameplay"] { color: var(--cse-subsystem-gameplay); }
.win-icon[data-subsystem="custom"] { color: var(--cse-subsystem-custom); }
@media (forced-colors: active) {
	.win-icon { color: CanvasText; }
}
</style>
