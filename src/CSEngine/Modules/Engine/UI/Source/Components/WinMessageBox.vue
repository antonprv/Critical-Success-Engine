<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { EMessageBoxButtons, CSMessageBoxController, EMessageBoxIcon, EMessageBoxResult } from "../Controls/MessageBoxController";
import { ForwardEvents, UseControl } from "../Core/UseControl";

const props = defineProps<{ controller: CSMessageBoxController; }>();
const emit = defineEmits<{ close: [result: EMessageBoxResult]; }>();

const c = UseControl(props.controller);
ForwardEvents(c.Events, emit, ["close"]);
defineExpose({ controller: c });

const IconNames: Record<EMessageBoxIcon, string> = {
	[EMessageBoxIcon.None]: "",
	[EMessageBoxIcon.Information]: "information",
	[EMessageBoxIcon.Warning]: "warning",
	[EMessageBoxIcon.Error]: "error",
	[EMessageBoxIcon.Question]: "question",
};

/** The title bar's X works only where Escape does: boxes with Cancel, or with just OK. */
const canClose = computed(() => c.Results.includes(EMessageBoxResult.Cancel) || c.Buttons === EMessageBoxButtons.Ok);

const buttons = ref<HTMLButtonElement[]>([]);
onMounted(() => buttons.value[c.DefaultButton]!.focus());
</script>

<template>
	<Transition name="win-modal">
	<div v-if="!c.Closed" class="win-messagebox">
		<section role="alertdialog" class="win-window win-messagebox__dialog" :aria-label="c.Title" tabindex="-1" @keydown="c.KeyDown($event.code)">
			<header class="win-window__titlebar">
				<span class="win-window__title">{{ c.Title }}</span>
				<button type="button" class="win-window__button win-window__button--close" aria-label="Close" :disabled="!canClose" @click="c.KeyDown('Escape')" />
			</header>
			<div class="win-messagebox__body">
				<div v-if="c.Icon !== EMessageBoxIcon.None" class="win-messagebox__icon" :class="`win-messagebox__icon--${IconNames[c.Icon]}`" />
				<p class="win-messagebox__text">{{ c.Text }}</p>
			</div>
			<div class="win-messagebox__buttons">
				<button
					v-for="(result, index) in c.Results"
					:key="result"
					ref="buttons"
					type="button"
					class="win-button"
					:class="{ 'win-button--default': index === c.DefaultButton }"
					@click="c.Choose(result)"
				>
					{{ CSMessageBoxController.Label(result) }}
				</button>
			</div>
		</section>
	</div>
	</Transition>
</template>
