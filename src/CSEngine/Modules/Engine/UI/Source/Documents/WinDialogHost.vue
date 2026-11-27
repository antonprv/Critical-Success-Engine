<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import WinMessageBox from "../Components/WinMessageBox.vue";
import type { CSDialogService } from "./Dialogs";
import WinLayoutView from "./WinLayoutView.vue";

/** Shows the modals of a CSDialogService, newest on top, each blocking everything under it. */
defineProps<{ service: CSDialogService; }>();
</script>

<template>
	<TransitionGroup name="win-modal" tag="div" class="win-dialog-host">
		<div v-for="dialog in service.Open" :key="dialog.Id" class="win-dialog-host__modal">
			<WinLayoutView v-if="dialog.Document" :document="dialog.Document" :width="dialog.Document.Layout.Root.Width" :height="dialog.Document.Layout.Root.Height" />
			<WinMessageBox v-else :controller="dialog.MessageBox!" />
		</div>
	</TransitionGroup>
</template>
