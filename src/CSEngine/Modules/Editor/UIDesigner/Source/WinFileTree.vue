<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import type { FFileNode } from "./FileTree";

defineProps<{
	nodes: readonly FFileNode[];
	expanded: (path: string) => boolean;
	selected: string | null;
	fileClass: string;
	selectedClass: string;
	folderClass: string;
	movable?: boolean;
}>();
const emit = defineEmits<{
	toggle: [path: string]; open: [id: string]; move: [event: DragEvent, folder: string];
}>();

function Drag(event: DragEvent, id: string): void {
	event.dataTransfer?.setData("text/ui-document", id);
}
</script>

<template>
	<ul class="win-file-tree">
		<li v-for="node in nodes" :key="node.Path">
			<button v-if="node.File" type="button" class="win-file-tree__row"
				:class="[fileClass, selected === node.File.Id && selectedClass]"
				:title="node.Path" :aria-current="selected === node.File.Id ? 'true' : undefined"
				:draggable="movable" @click="emit('open', node.File.Id)" @dragstart="Drag($event, node.File.Id)">
				<span class="win-file-tree__arrow" aria-hidden="true" />
				<span class="win-file-tree__icon win-file-tree__icon--file" aria-hidden="true" />
				<span class="win-file-tree__label">{{ node.Label }}</span>
			</button>
			<template v-else>
				<button type="button" class="win-file-tree__row" :class="folderClass"
					:aria-expanded="expanded(node.Path)" :title="node.Path"
					@click="emit('toggle', node.Path)" @dragover="movable && $event.preventDefault()"
					@drop="movable && emit('move', $event, node.Path)">
					<span class="win-file-tree__arrow win-file-tree__arrow--folder" aria-hidden="true" />
					<span class="win-file-tree__icon win-file-tree__icon--folder" aria-hidden="true" />
					<span class="win-file-tree__label">{{ node.Label }}</span>
				</button>
				<WinFileTree v-if="expanded(node.Path) && node.Children.length"
					:nodes="node.Children" :expanded="expanded" :selected="selected"
					:file-class="fileClass" :selected-class="selectedClass" :folder-class="folderClass" :movable="movable"
					@toggle="emit('toggle', $event)" @open="emit('open', $event)" @move="(event, folder) => emit('move', event, folder)" />
			</template>
		</li>
	</ul>
</template>

<style>
.win-file-tree { list-style: none; margin: 0; padding: 0; user-select: none; }
.win-file-tree .win-file-tree { padding-inline-start: 10px; }
.win-file-tree li { position: relative; }
.win-file-tree .win-file-tree > li::before { content: ""; pointer-events: none; position: absolute; inset: 0 auto 0 -4px; width: 4px; border-inline-start: 1px solid color-mix(in srgb, currentColor 22%, transparent); }
.win-file-tree .win-file-tree > li:last-child::before { bottom: 50%; }
.win-file-tree__row { display: flex; width: 100%; align-items: center; gap: 4px; padding: 2px 4px; min-height: 22px; border: 0; border-radius: 2px; color: inherit; background: transparent; text-align: start; font: inherit; cursor: pointer; }
.win-file-tree__row:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
.win-file-tree__row[aria-current="true"] { background: color-mix(in srgb, currentColor 20%, transparent); }
.win-file-tree__row:focus-visible { outline: 1px dotted currentColor; outline-offset: -2px; }
.win-file-tree__label { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.win-file-tree__arrow { flex: 0 0 8px; display: grid; place-items: center; }
.win-file-tree__arrow--folder::before { content: ""; width: 5px; height: 5px; border: solid currentColor; border-width: 0 1px 1px 0; transform: rotate(-45deg); }
.win-file-tree__row[aria-expanded="true"] .win-file-tree__arrow::before { transform: rotate(45deg); }
.win-file-tree__icon { box-sizing: border-box; flex: 0 0 12px; height: 10px; }
.win-file-tree__icon--file { height: 11px; border: 1px solid currentColor; border-radius: 1px 3px 1px 1px; opacity: .65; }
.win-file-tree__icon--folder { background: var(--kit-primary, #c2a653); clip-path: polygon(0 0, 44% 0, 57% 22%, 100% 22%, 100% 100%, 0 100%); }
.win-kit--classic .win-file-tree__icon--folder { background: #c2a653; }
</style>
