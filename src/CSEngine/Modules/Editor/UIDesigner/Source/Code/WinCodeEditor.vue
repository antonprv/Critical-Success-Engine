<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { CSCodeSession } from "./CodeSession";
import { CSMonacoView } from "./MonacoView";
import WinFileTree from "../WinFileTree.vue";
import { BuildFileTree, type FFileNode } from "../FileTree";
import { UseKit, EWinKit } from "@cse/ui";

const props = defineProps<{ session: CSCodeSession; dark?: boolean; fontSize?: number | undefined; }>();
const emit = defineEmits<{ message: [text: string]; }>();

const host = ref<HTMLElement>();
let view: CSMonacoView | null = null;
const kit = UseKit();

onMounted(async () => {
	// Monaco is big: it loads when the code tab first shows.
	const { monaco } = await import("./MonacoSetup");
	if (host.value) view = new CSMonacoView(monaco, host.value, props.session, props.dark, props.fontSize, kit.Kit === EWinKit.Classic);
});
onBeforeUnmount(() => view?.Dispose());
watch(() => props.dark, (dark) => view?.SetDark(dark));
watch(() => props.fontSize, (size) => view?.SetFontSize(size ?? 13));
watch(() => kit.Kit, () => view?.SetWindowsScrollbars(kit.Kit === EWinKit.Classic));

async function Open(path: string): Promise<void> {
	const problem = await props.session.Open(path);
	if (problem) emit("message", problem);
}

function Close(path: string): void {
	const tab = props.session.Tab(path)!;
	// Nothing changed is lost without asking.
	const confirmed = !tab.Changed || window.confirm(`${path} has changes that aren't saved. Close it anyway?`);
	if (confirmed) props.session.Close(path, true);
}

const Name = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

const showHidden = ref(false);
const collapsed = ref(new Set<string>());
const files = computed(() => BuildFileTree(props.session.State.Files
	.filter((path) => showHidden.value || (!/^Content\//i.test(path) && !/(?:\.ui\.json|(?:^|\/)ui\.manifest\.json)$/i.test(path)))
	.map((path) => ({ Path: path, Id: path }))));
function Toggle(path: string): void {
	if (collapsed.value.has(path)) collapsed.value.delete(path);
	else collapsed.value.add(path);
}
function CollapseAll(): void {
	const paths = new Set<string>();
	function Walk(nodes: FFileNode[]): void {
		for (const node of nodes) if (!node.File) {
			paths.add(node.Path);
			Walk(node.Children);
		}
	}
	Walk(files.value);
	collapsed.value = paths;
}
</script>

<template>
	<div class="win-code">
		<nav class="win-code__files" aria-label="Code files">
			<div class="win-code__tools">
				<button type="button" class="win-button" aria-label="Collapse all" title="Collapse all" @click="CollapseAll">
					<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 2 4 4 4-4M4 14l4-4 4 4" /></svg>
				</button>
				<button type="button" class="win-button" aria-label="Show hidden files" title="Show hidden files" :aria-pressed="showHidden" @click="showHidden = !showHidden">
					<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 8s2.5-4 7-4 7 4 7 4-2.5 4-7 4-7-4-7-4Z" /><circle cx="8" cy="8" r="2" /></svg>
				</button>
			</div>
			<div class="win-code__tree">
				<WinFileTree :nodes="files" :expanded="(path) => !collapsed.has(path)" :selected="session.State.Active"
					file-class="win-code__file" selected-class="win-code__file--active" folder-class="win-code__folder"
					@toggle="Toggle" @open="Open" />
			</div>
		</nav>
		<div class="win-code__main">
			<div class="win-code__tabs" role="tablist">
				<div
					v-for="tab in session.State.Tabs"
					:key="tab.Path"
					class="win-code__tab"
					:class="{ 'win-code__tab--active': tab.Path === session.State.Active, 'win-code__tab--changed': tab.Changed }"
					role="tab"
					:aria-selected="tab.Path === session.State.Active"
					:title="tab.Path"
				>
					<button type="button" class="win-code__tab-name" @click="session.Activate(tab.Path)">{{ Name(tab.Path) }}<span v-if="tab.Changed" class="win-code__changed" aria-label="changed"> ●</span></button>
					<button type="button" class="win-code__tab-close" :aria-label="`Close ${Name(tab.Path)}`" @click="Close(tab.Path)">×</button>
				</div>
			</div>
			<div v-show="session.State.Active" ref="host" class="win-code__editor" />
			<div v-if="!session.State.Active" class="win-code__empty">Pick a file on the left. Ctrl+S saves it.</div>
		</div>
	</div>
</template>

<style scoped>
.win-code {
	display: flex; height: 100%; min-height: 0;
	--d-panel: var(--kit-panel, var(--face));
	--d-surface: var(--kit-surface, var(--face));
	--d-field: var(--kit-field, var(--window));
	--d-ink: var(--kit-ink, var(--text));
	--d-muted: var(--kit-muted, var(--text));
	--d-line: var(--kit-line, var(--shadow));
	--code-paper: color-mix(in srgb, var(--d-field) 96%, black);
	--code-tabbar: color-mix(in srgb, var(--d-surface) 90%, black);
	color: var(--d-ink);
}
.tw-dark .win-code { --code-paper: color-mix(in srgb, var(--d-field) 86%, black); --code-tabbar: color-mix(in srgb, var(--d-surface) 76%, black); }
.win-code__files { display: flex; flex-direction: column; width: clamp(160px, 22%, 260px); min-width: 0; flex-shrink: 0; border-inline-end: 1px solid var(--d-line); background: var(--d-panel); }
.win-code__tools { display: flex; gap: 4px; padding: 4px; border-bottom: 1px solid var(--d-line); }
.win-code__tools .win-button { display: grid; place-items: center; min-width: 24px; min-height: 24px; padding: 0; }
.win-code__tools .win-button[aria-pressed="true"] { background: color-mix(in srgb, var(--d-ink) 20%, var(--d-panel)); color: var(--d-ink); }
.win-code__tools svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.25; }
.win-code__tree { overflow: auto; padding: 4px; }
.win-code__editor :deep(.monaco-editor-background), .win-code__editor :deep(.margin) { background-color: var(--code-paper); }
.win-code__editor :deep(.monaco-editor .line-numbers) { color: var(--d-muted); }
.win-code__main { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.win-code__tabs { display: flex; gap: 2px; overflow-x: auto; border-bottom: 1px solid var(--d-line); background: var(--code-tabbar); }
.win-code__tab { display: flex; align-items: center; border: 1px solid var(--d-line, #ccc); border-bottom: 0; background: var(--d-panel); }
.win-code__tab { color: var(--d-muted); }
.win-code__tab--active { background: var(--d-field); color: var(--d-ink); font-weight: bold; }
.win-code__tab-name, .win-code__tab-close { border: 0; background: transparent; color: inherit; font: inherit; padding: 2px 6px; cursor: pointer; }
.win-code__changed { color: var(--d-selected, var(--select, #316ac5)); }
.win-code__editor { flex: 1; min-height: 0; }
.win-code__empty { padding: 16px; opacity: .7; }
.win-code__main { background: var(--code-paper); color: var(--d-ink); }
</style>
