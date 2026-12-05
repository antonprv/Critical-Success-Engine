<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onBeforeUnmount, onMounted, ref, type PropType, type VNode } from "vue";
import type { FLayoutNode } from "../Documents/Layout";
import type { CSUiDocument } from "../Documents/UiDocument";
import { PanelShown, SlotNodes, CSSplitController } from "../Controls/SplitController";
import { CSWindowController, EWindowState } from "../Controls/WindowController";
import { UsePointerTracking } from "../Core/PointerTracking";
import { UseControl } from "../Core/UseControl";

type IHideableControl = { Events?: { On: (event: string, handler: () => void) => () => void; }; };

/** A split stays only while one of its panels is still open. An empty split leaves no gap. */
function BranchShown(document: CSUiDocument, node: FLayoutNode): boolean {
	if (node.Type === "split") return (node.Children ?? []).some((child) => BranchShown(document, child));
	return PanelShown(document.Find(node.Name)?.Controller ?? null);
}

/**
 * Photocraft's split: children fill the parent in a row or a column, and a sash between two of them
 * changes only that pair. A window here is a docked panel, not a floating window.
 */
export default defineComponent({
	name: "WinSplit",
	props: {
		node: { type: Object as PropType<FLayoutNode>, required: true },
		controller: { type: Object as PropType<CSSplitController>, required: true },
		document: { type: Object as PropType<CSUiDocument>, required: true },
	},
	setup(props, { slots }) {
		const c = UseControl(props.controller);
		const tick = ref(0);
		const track = UsePointerTracking();
		const offs: (() => void)[] = [];

		onMounted(() => {
			for (const child of props.node.Children ?? []) {
				const controller = props.document.Find(child.Name)?.Controller as IHideableControl | null;
				if (!controller?.Events) continue;
				const bump = (): void => { tick.value += 1; };
				offs.push(controller.Events.On("visible-change", bump));
				offs.push(controller.Events.On("close", bump));
			}
		});
		onBeforeUnmount(() => { for (const off of offs) off(); });

		function OnSash(event: PointerEvent, place: number, left: number, right: number): void {
			if (event.button !== 0) return;
			event.preventDefault();
			const bar = event.currentTarget as HTMLElement;
			const panes = [...bar.parentElement!.querySelectorAll(":scope > .win-split__pane:not([hidden])")] as HTMLElement[];
			const across = props.node.Props["Axis"] === "vertical";
			const start = across ? event.clientY : event.clientX;
			const size = (pane: HTMLElement): number => across ? pane.getBoundingClientRect().height : pane.getBoundingClientRect().width;
			const pair = size(panes[place]!) + size(panes[place + 1]!);
			if (pair <= 0) return;
			const before = size(panes[place]!);
			track((move) => {
				const at = across ? move.clientY : move.clientX;
				c.MoveSash(left, right, (before + at - start) / pair);
				props.node.Props["Weights"] = [...c.Weights];
			}, () => props.document.Events.Emit("widget-event", props.node.Name, "weights", [[...c.Weights]]));
		}

		return () => {
			tick.value;
			const children = props.node.Children ?? [];
			const vnodes = SlotNodes(slots.default?.() ?? []);
			const entries = children.map((child, index) => ({ child, vnode: vnodes[index], index, shown: BranchShown(props.document, child) }));
			const weights = c.Weights;
			const shown = entries.reduce((sum, entry) => sum + (entry.shown && entry.vnode ? weights[entry.index] ?? 1 : 0), 0) || 1;
			const panes: VNode[] = [];
			let previous: number | undefined;
			let place = 0;
			for (const entry of entries) {
				if (!entry.vnode) continue;
				if (!entry.shown) {
					const panel = props.document.Find(entry.child.Name)?.Controller;
					if (panel instanceof CSWindowController && panel.KeepMountedWhenHidden
						&& !panel.Closed && panel.State !== EWindowState.Minimized) {
						panes.push(h("div", { key: `pane:${entry.child.Name}`, class: "win-split__pane", hidden: true, style: { display: "none" } }, [entry.vnode]));
					}
					continue;
				}
				if (previous !== undefined) {
					const left = previous;
					const leftPlace = place - 1;
					panes.push(h("div", {
						key: `sash:${left}:${entry.index}`,
						class: ["win-splitter", props.node.Props["Axis"] === "vertical" ? "win-splitter--horizontal" : "win-splitter--vertical"],
						role: "separator",
						onPointerdown: (event: PointerEvent) => OnSash(event, leftPlace, left, entry.index),
					}));
				}
				const share = (weights[entry.index] ?? 1) / shown;
				panes.push(h("div", { key: `pane:${entry.child.Name}`, class: "win-split__pane", style: { flex: `${share} 1 0` } }, [entry.vnode]));
				previous = entry.index;
				place++;
			}
			return h("div", { class: ["win-split", props.node.Props["Axis"] === "vertical" ? "win-split--vertical" : "win-split--horizontal"] }, panes);
		};
	},
});
</script>
