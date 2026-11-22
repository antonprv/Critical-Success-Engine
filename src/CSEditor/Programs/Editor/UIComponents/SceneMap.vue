<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, type ComponentPublicInstance } from "vue";
import { ApplyLiveMarks, type LiveViewportPose } from "../../../Modules/SceneEdit/Source/LivePoses";
import type { ViewportMark } from "../../../Modules/SceneEdit/Source/EditorViewport";

/** Top view of entity positions. Blender X grows right, Y grows up. This is not the render viewport. */
const SceneMap = defineComponent({
	name: "SceneMap",
	inheritAttrs: false,
	ui: { name: "Scene map", category: "Editor", size: [640, 360] },
	props: {
		marks: { type: String, default: "[]", ui: "Marks" },
		livePoses: { type: String, default: "[]" },
		selected: { type: String, default: "", ui: "Selected" },
		active: { type: Boolean, default: true, ui: "Active" },
		shown: { type: Boolean, default: false, ui: "Shown" },
	},
	emits: ["select", "move", "drop", "nudge", "delete", "create", "duplicate", "undo", "redo", "order", "copy", "cut", "paste"],
	setup(props, { emit }) {
		const pointerHandlers = new WeakMap<Element, EventListener>();
		/** Verified poses move the top view. The saved marks string stays unchanged. */
		const shownMarks = (): ViewportMark[] => {
			const saved = JSON.parse(props.marks) as ViewportMark[];
			let poses: LiveViewportPose[] | null = null;
			let hideMissing = false;
			try {
				const value = JSON.parse(props.livePoses) as unknown;
				if (Array.isArray(value)) poses = value as LiveViewportPose[];
				else if (value && typeof value === "object" && Array.isArray((value as { poses?: unknown }).poses)) {
					const body = value as { poses: LiveViewportPose[]; hideMissing?: unknown };
					poses = body.poses;
					hideMissing = body.hideMissing === true;
				}
			} catch { /* An unreadable overlay leaves the authored marks in place. */ }
			return ApplyLiveMarks(saved, poses, hideMissing);
		};
		const onDrop = (event: DragEvent) => {
			event.preventDefault();
			emit("drop", event.dataTransfer?.getData("text/plain") ?? "");
		};
		const onDragover = (event: DragEvent) => event.preventDefault();
		const onKeydown = (event: KeyboardEvent) => {
			if (event.key === "Delete" || event.key === "Backspace") {
				event.preventDefault();
				emit("delete");
				return;
			}
			if (event.key === "Insert") {
				event.preventDefault();
				emit("create");
				return;
			}
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
				event.preventDefault();
				emit("duplicate");
				return;
			}
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
				event.preventDefault();
				emit(event.shiftKey ? "redo" : "undo");
				return;
			}
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
				event.preventDefault();
				emit("redo");
				return;
			}
			if ((event.ctrlKey || event.metaKey) && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
				event.preventDefault();
				emit("order", event.key === "ArrowUp" ? "-1" : "1");
				return;
			}
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
				event.preventDefault();
				emit("copy");
				return;
			}
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "x") {
				event.preventDefault();
				emit("cut");
				return;
			}
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
				event.preventDefault();
				emit("paste");
				return;
			}
			if (!event.ctrlKey && !event.altKey && !event.metaKey && event.key.length === 1) {
				let names: string[] = [];
				try {
					names = shownMarks().map((mark) => mark.Name);
				} catch {
					names = [];
				}
				const letter = event.key.toLocaleLowerCase();
				const start = names.indexOf(props.selected);
				for (let offset = 1; offset <= names.length; offset++) {
					const name = names[(Math.max(0, start) + offset) % names.length];
					if (name?.toLocaleLowerCase().startsWith(letter) && name !== props.selected) {
						event.preventDefault();
						emit("select", name);
						return;
					}
				}
			}
			const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
			const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
			if (event.ctrlKey || event.metaKey || (!horizontal && !vertical)) return;
			event.preventDefault();
			const step = event.shiftKey ? 0.1 : 1;
			const negative = event.key === "ArrowLeft" || event.key === "ArrowDown";
			emit("nudge", JSON.stringify({ Axis: horizontal ? "x" : "y", Delta: negative ? -step : step }));
		};
		return () => {
			if (!props.shown || !props.active) return h("div", { "data-scene-map": "true", tabindex: 0, style: { display: "none" }, onKeydown });
			const marks = shownMarks();
			if (marks.length === 0) {
				return h("div", { class: "editor-map", "data-scene-map": "true", tabindex: 0, onDragover, onDrop, onKeydown }, "No positions");
			}
			const xs = marks.map((mark) => mark.X);
			const zs = marks.map((mark) => mark.Z);
			const minX = Math.min(...xs) - 2;
			const maxX = Math.max(...xs) + 2;
			const minZ = Math.min(...zs) - 2;
			const maxZ = Math.max(...zs) + 2;
			const width = Math.max(1, maxX - minX);
			const height = Math.max(1, maxZ - minZ);
			return h("svg", {
				class: "editor-map",
				"data-scene-map": "true",
				viewBox: `0 0 ${width} ${height}`,
				tabindex: 0,
				onDragover,
				onDrop,
				onKeydown,
			}, marks.map((mark) => h("g", {
				class: mark.Name === props.selected ? "editor-map__mark editor-map__mark--selected" : "editor-map__mark",
				transform: `translate(${mark.X - minX} ${mark.Z - minZ})`,
				ref: (element: Element | ComponentPublicInstance | null) => {
					if (!(element instanceof SVGElement)) return;
					const previous = pointerHandlers.get(element);
					if (previous) element.removeEventListener("pointerdown", previous);
					const down: EventListener = (raw) => {
						const event = raw as PointerEvent;
						const svg = (event.currentTarget as SVGElement).ownerSVGElement;
						if (!svg || event.button !== 0) return;
						const startX = event.clientX;
						const startY = event.clientY;
						svg.setPointerCapture(event.pointerId);
						const cleanup = () => {
							svg.removeEventListener("pointerup", finish);
							svg.removeEventListener("pointercancel", cancel);
						};
						const cancel = (up: PointerEvent) => { if (up.pointerId === event.pointerId) cleanup(); };
						const finish = (up: PointerEvent) => {
							if (up.pointerId !== event.pointerId) return;
							cleanup();
							if (Math.hypot(up.clientX - startX, up.clientY - startY) < 4) { emit("select", mark.Name); return; }
							const matrix = svg.getScreenCTM();
							if (!matrix) return;
							const point = new DOMPoint(up.clientX, up.clientY).matrixTransform(matrix.inverse());
							const x = Math.round((minX + point.x) * 10) / 10;
							const y = Math.round((-(minZ + point.y)) * 10) / 10;
							emit("move", JSON.stringify({ Name: mark.Name, X: x, Y: y }));
						};
						svg.addEventListener("pointerup", finish);
						svg.addEventListener("pointercancel", cancel);
					};
					pointerHandlers.set(element, down);
					element.addEventListener("pointerdown", down);
				},
			}, [
				h("circle", { r: 0.35 }),
				h("text", { y: -0.5, "text-anchor": "middle" }, mark.Name),
			])));
		};
	},
});

export default SceneMap;
</script>

<style>
.editor-map { width: 100%; height: 100%; color: var(--kit-ink, var(--text, #e9edf6)); background: transparent; }
.editor-map__mark { cursor: default; }
.editor-map__mark circle { fill: currentColor; }
.editor-map__mark text { fill: currentColor; font-size: 0.7px; }
.editor-map__mark--selected circle { stroke: currentColor; stroke-width: 0.12; }
</style>
