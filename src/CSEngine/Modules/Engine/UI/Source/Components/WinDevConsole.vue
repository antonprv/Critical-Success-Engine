<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import "../Styles/Fonts/JetBrainsMono/JetBrainsMono.css";
import { CSDevConsoleController } from "../Controls/DevConsoleController";
import { UseControl } from "../Core/UseControl";

const props = defineProps<{ controller?: CSDevConsoleController; }>();
const c = UseControl(props.controller ?? new CSDevConsoleController());
defineExpose({ controller: c });

const input = ref<HTMLInputElement | null>(null);

/** Unreal's console colors (BaseInput.ini). */
const KindColors = { command: "rgb(144,109,185)", variable: "rgb(86,158,86)", history: "rgb(180,180,180)" } as const;

/** The log lines shown: the newest at the bottom, less how far it is scrolled back. */
const visible = computed(() => c.Lines.slice(0, Math.max(0, c.Lines.length - c.Scroll)));

// the input line takes the keyboard while the console is up
watch(() => c.Mode, async (mode) => {
	if (mode !== "closed") {
		await nextTick();
		input.value?.focus();
	}
}, { immediate: true });

function OnInput(event: Event): void {
	c.Input((event.target as HTMLInputElement).value);
}

/** Keys stay in the console: the game never sees what is typed. */
function OnKey(event: KeyboardEvent): void {
	event.stopPropagation();
	if (c.KeyDown(event.code, { Shift: event.shiftKey, Ctrl: event.ctrlKey })) {
		event.preventDefault();
	}
}
</script>

<template>
	<div v-if="c.Mode !== 'closed'" class="dev-console cse-mono" :class="`dev-console--${c.Mode}`" @keyup.stop>
		<div v-if="c.Mode === 'open'" class="dev-console__log" @wheel.prevent="c.Wheel($event.deltaY)">
			<div v-for="(line, index) in visible" :key="index" class="dev-console__line" :style="{ color: line.Color }">{{ line.Text || " " }}</div>
		</div>
		<div class="dev-console__input">
			<div v-if="c.Completions.length > 0" class="dev-console__completions" role="listbox">
				<div
					v-for="(item, index) in c.Shown.Items"
					:key="item.Command"
					class="dev-console__completion"
					:class="{ 'dev-console__completion--picked': index === c.Cursor }"
					role="option"
					:aria-selected="index === c.Cursor"
					@mousedown.prevent="c.Choose(index)"
				>
					<span class="dev-console__command" :style="{ color: index === c.Cursor ? 'rgb(255,255,255)' : KindColors[item.Kind] }">{{ item.Command }}</span>
					<span v-if="item.Help" class="dev-console__help">{{ item.Help }}</span>
				</div>
				<div v-if="c.Shown.More > 0" class="dev-console__completion dev-console__more">[{{ c.Shown.More }} more matches]</div>
			</div>
			<span class="dev-console__prompt">&nbsp;&gt;&nbsp;</span>
			<span class="dev-console__field">
				<span class="dev-console__ghost" aria-hidden="true"><span class="dev-console__typed">{{ c.Value }}</span>{{ c.Precompleted }}</span>
				<input
					ref="input"
					class="dev-console__text"
					:value="c.Value"
					spellcheck="false"
					autocomplete="off"
					aria-label="Console"
					@input="OnInput"
					@keydown="OnKey"
				>
			</span>
		</div>
	</div>
</template>

<style>
.dev-console {
	position: absolute;
	inset: 0;
	pointer-events: none;
	font-size: 13px;
	line-height: 16px;
	color: rgb(230, 230, 230);
	text-shadow: 1px 1px 0 #000;
}

.dev-console__log {
	position: absolute;
	inset: 0 0 25% 0;
	display: flex;
	flex-direction: column;
	justify-content: flex-end;
	overflow: hidden;
	padding: 0 4px 5px;
	background: rgba(0, 0, 0, 0.85);
	pointer-events: auto;
	user-select: text;
}

.dev-console__line {
	white-space: pre-wrap;
	word-break: break-all;
}

.dev-console__input {
	position: absolute;
	left: 0;
	right: 0;
	bottom: 0;
	display: flex;
	align-items: center;
	height: 22px;
	background: rgba(0, 0, 0, 0.85);
	border-top: 2px solid rgb(140, 140, 140);
	pointer-events: auto;
}

/* the big console: the input line right under the log, at three quarters of the height */
.dev-console--open .dev-console__input {
	top: 75%;
	bottom: auto;
}

.dev-console__prompt {
	white-space: pre;
}

.dev-console__field {
	position: relative;
	flex: 1;
	height: 16px;
}

.dev-console__ghost,
.dev-console__text {
	position: absolute;
	inset: 0;
	margin: 0;
	padding: 0;
	font: inherit;
	letter-spacing: inherit;
	white-space: pre;
}

/* the faded rest of the picked completion, behind what is typed */
.dev-console__ghost {
	color: rgb(100, 100, 100);
}

.dev-console__typed {
	visibility: hidden;
}

.dev-console__text {
	width: 100%;
	border: 0;
	outline: 0;
	background: transparent;
	color: rgb(230, 230, 230);
	caret-color: rgb(255, 255, 255);
	text-shadow: inherit;
}

/* above the input line, the nearest match at the bottom (Unreal draws them upwards) */
.dev-console__completions {
	position: absolute;
	left: calc(3ch - 4px);
	bottom: calc(100% + 2px);
	display: flex;
	flex-direction: column-reverse;
	padding: 4px;
	background: rgba(0, 0, 0, 0.85);
	border: 1px solid rgb(140, 140, 140);
	max-width: calc(100% - 3ch);
}

.dev-console__completion {
	display: flex;
	gap: 6px;
	white-space: pre;
	cursor: default;
}

.dev-console__completion--picked {
	background: rgb(0, 50, 0);
}

.dev-console__command {
	min-width: 24ch;
}

.dev-console__help,
.dev-console__more {
	color: rgb(100, 100, 100);
	overflow: hidden;
	text-overflow: ellipsis;
}
</style>
