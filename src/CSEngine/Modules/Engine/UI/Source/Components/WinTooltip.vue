<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import type { CSTooltipController } from "../Controls/TooltipController";
import { ForwardEvents, UseControl } from "../Core/UseControl";

const props = defineProps<{ controller: CSTooltipController; }>();
const emit = defineEmits<{ show: []; hide: []; }>();

const c = UseControl(props.controller);
ForwardEvents(c.Events, emit, ["show", "hide"]);
defineExpose({ controller: c });
</script>

<template>
	<span class="win-tooltip-host" @pointerenter="c.PointerEnter()" @pointerleave="c.PointerLeave()" @pointerdown="c.PointerDown()">
		<slot />
		<Transition name="win-tip"><span v-if="c.Shown" role="tooltip" class="win-tooltip">{{ c.Text }}</span></Transition>
	</span>
</template>
