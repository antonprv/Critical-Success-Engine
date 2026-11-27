<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed } from "vue";
import { CSProgressBarController, EProgressState } from "../Controls/ProgressBarController";
import { ForwardEvents, UseControl } from "../Core/UseControl";

const props = defineProps<{ controller?: CSProgressBarController; }>();
const emit = defineEmits<{ change: [value: number]; complete: []; "state-change": [state: EProgressState]; "marquee-change": [marquee: boolean]; }>();

const c = UseControl(props.controller ?? new CSProgressBarController());
ForwardEvents(c.Events, emit, ["change", "complete", "state-change", "marquee-change"]);
defineExpose({ controller: c });

const StateClass = { [EProgressState.Normal]: "", [EProgressState.Paused]: "win-progress--paused", [EProgressState.Error]: "win-progress--error" } as const;
const stateClass = computed(() => StateClass[c.State]);
</script>

<template>
	<div
		role="progressbar"
		class="win-progress"
		:class="[stateClass, { 'win-progress--marquee': c.Marquee, 'win-progress--boot': c.Variant === 'boot' }]"
		:aria-valuemin="c.Min"
		:aria-valuemax="c.Max"
		:aria-valuenow="c.Marquee ? undefined : c.Value"
	>
		<div class="win-progress__fill" :style="{ width: `${c.Percent}%` }" />
	</div>
</template>
