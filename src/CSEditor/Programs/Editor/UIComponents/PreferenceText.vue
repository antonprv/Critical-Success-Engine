<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { nextTick, watch } from "vue";
import { CSTextBoxController, UseControl, WinTextBox } from "@cse/ui";
const props = withDefaults(defineProps<{ value: string; label: string; placeholder?: string; }>(), { placeholder: "" });
const emit = defineEmits<{ change: [value: string]; }>();
const field = UseControl(new CSTextBoxController({ Value: props.value, Placeholder: props.placeholder }));
watch(() => props.value, (value) => field.SetValue(value));
function Change(value: string): void { if (value !== props.value) emit("change", value); void nextTick(() => field.SetValue(props.value)); }
</script>
<template><WinTextBox :controller="field" :aria-label="label" @change="Change" /></template>
