<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { watch } from "vue";
import { CSComboBoxController, UseControl, WinComboBox } from "@cse/ui";
const props = defineProps<{ value: string; label: string; options: { Value: string; Label: string; }[]; }>();
const emit = defineEmits<{ change: [value: string]; }>();
const combo = UseControl(new CSComboBoxController<string>({ Options: [] }));
function KeyDown(event: KeyboardEvent): void {
	if (["Enter", "Escape", "Space", "ArrowUp", "ArrowDown", "Home", "End", "F4"].includes(event.code)) {
		event.stopPropagation(); event.preventDefault();
	}
}
watch(() => [props.value, props.options] as const, () => {
	combo.Options.splice(0, combo.Options.length, ...props.options);
	combo.Choose(props.options.findIndex((option) => option.Value === props.value));
}, { immediate: true });
</script>
<template><WinComboBox :controller="combo" :embedded="false" popup-class="preferences-combo-list" :max-popup-height="288" :aria-label="label" @keydown="KeyDown" @change="(_index, value) => { if (value !== props.value) emit('change', value); }" /></template>
<style>
.preferences-combo-list .win-combobox__option { min-height: 24px; line-height: 24px; padding: 0 8px; }
</style>
