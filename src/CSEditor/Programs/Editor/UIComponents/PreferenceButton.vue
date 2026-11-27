<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { watch } from "vue";
import { CSButtonController, UseControl, WinButton } from "@cse/ui";
const props = withDefaults(defineProps<{ label: string; enabled?: boolean; }>(), { enabled: true });
const emit = defineEmits<{ click: []; }>();
const button = UseControl(new CSButtonController({ Label: props.label, Enabled: props.enabled }));
watch(() => props.label, (label) => { button.Label = label; });
watch(() => props.enabled, (enabled) => button.SetEnabled(enabled));
</script>
<template><WinButton :controller="button" @click="emit('click')"><slot>{{ label }}</slot></WinButton></template>
