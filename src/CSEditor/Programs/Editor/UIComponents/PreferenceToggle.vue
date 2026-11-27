<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { nextTick, watch } from "vue";
import { CSCheckBoxController, UseControl, WinCheckBox } from "@cse/ui";
const props = defineProps<{ checked: boolean; label: string; disabled?: boolean; }>();
const emit = defineEmits<{ change: [checked: boolean]; }>();
const checkbox = UseControl(new CSCheckBoxController({ Label: props.label }));
watch(() => props.checked, (value) => { checkbox.Checked = value; }, { immediate: true });
watch(() => props.disabled, (value) => checkbox.SetEnabled(!value), { immediate: true });
function Change(): void { if (checkbox.Checked === props.checked) return; emit("change", checkbox.Checked); void nextTick(() => { checkbox.Checked = props.checked; }); }
</script>
<template><WinCheckBox :controller="checkbox" :aria-label="label" @change="Change" /></template>
