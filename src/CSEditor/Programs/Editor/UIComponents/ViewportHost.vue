<!-- Created by Anton Piruev in 2026. Any direct commercial use of derivative work is strictly prohibited. -->
<script lang="ts">
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { IEditorViewport, FViewportMark } from "../../../Modules/SceneEdit/Source/EditorViewport";
import type { FPreviewGizmoMode } from "../../../Modules/SceneEdit/Source/PreviewGizmo";
import { SnapTargets, type FPreviewSnapOptions, type FPreviewSnapTarget } from "../../../Modules/SceneEdit/Source/PreviewSnapOptions";
import { UseSceneContextMenu } from "./SceneContextMenu";
import { EntityActionLabel } from "../Source/SceneActionLabels";
import { PhysicalCode, Pressed, ReadKeymap } from "../Source/EditorKeymap";
import { ApplyLiveMarks, type FLiveViewportPose } from "../../../Modules/SceneEdit/Source/LivePoses";

/** The Scene tab's CSRender canvas. The schematic map stays beside it. */
const ViewportHost = defineComponent({
	name: "ViewportHost",
	inheritAttrs: false,
	ui: { name: "Viewport", category: "Editor", size: [640, 360] },
	props: {
		active: { type: Boolean, default: true, ui: "Active" },
		marks: { type: String, default: "[]", ui: "Marks" },
		tool: { type: String, default: "move", ui: "Tool" },
		space: { type: String, default: "world", ui: "Space" },
		snap: { type: Boolean, default: false, ui: "Snap" },
		editorBackground: { type: Boolean, default: true, ui: "Editor background" },
		selected: { type: String, default: "", ui: "Selected" },
		mapCaptureRequest: { type: Number, default: 0 },
		cameraRequest: { type: String, default: "" },
		canPaste: { type: Boolean, default: false },
		keymap: { type: String, default: "", ui: "Keymap" },
		livePoses: { type: String, default: "[]" },
	},
	emits: ["select", "transform", "undo", "redo", "sceneCommand", "tool", "toggleSnap", "interaction", "mapCapture"],
	setup(props, { emit }) {
		const pointers = new Set<number>();
		const keys = new Set<string>();
		let wheelIdle: ReturnType<typeof setTimeout> | undefined;
		let interacting = false;
		const syncInteraction = (): void => {
			const busy = props.active && (pointers.size > 0 || keys.size > 0 || wheelIdle !== undefined);
			if (busy === interacting) return;
			interacting = busy;
			emit("interaction", busy);
		};
		const resetInteraction = (): void => {
			pointers.clear();
			keys.clear();
			clearTimeout(wheelIdle);
			wheelIdle = undefined;
			syncInteraction();
		};
		const endPointer = (event: PointerEvent): void => {
			pointers.delete(event.pointerId);
			syncInteraction();
		};
		const note = ref("");
		const transformHint = ref("");
		const canvas = ref<HTMLCanvasElement | null>(null);
		const overlay = ref<SVGSVGElement | null>(null);
		const snapOptions = ref<FPreviewSnapOptions>({ Target: "increment", Absolute: false, Rotate: false, Scale: false });
		let theme: MutationObserver | undefined;
		const context = UseSceneContextMenu((command) => emit("sceneCommand", command));
		let rightDown: { x: number; y: number; } | undefined;
		let generation = 0;
		let cancel = { cancelled: false };
		let view: IEditorViewport | null = null;
		let pendingCapture: number | undefined;
		const capture = (request: number): void => {
			pendingCapture = undefined;
			let image = "";
			try { image = view?.CapturePreview?.() ?? ""; }
			catch { /* EditorForm reports a capture failure. */ }
			emit("mapCapture", { request, image });
		};
		const clips = ref<readonly string[]>([]);
		const clip = ref("");
		const time = ref(0);
		const duration = ref(0);
		const playing = ref(false);
		const poses = new Map<string, { clip: string; time: number; }>();
		let animationFrame = 0;
		let previousTime = 0;
		const pause = (): void => {
			playing.value = false;
			if (animationFrame) cancelAnimationFrame(animationFrame);
			animationFrame = 0;
			previousTime = 0;
		};
		const refreshClips = (force = false): void => {
			const next = view?.AnimationClips?.(props.selected) ?? [];
			const nextDuration = view?.AnimationDuration?.(props.selected, clip.value) ?? 0;
			if (!force && next.length === clips.value.length && next.every((name, index) => name === clips.value[index]) && nextDuration === duration.value) return;
			pause();
			clips.value = next;
			const saved = poses.get(poseKey());
			clip.value = saved && clips.value.includes(saved.clip) ? saved.clip : clips.value[0] ?? "";
			duration.value = view?.AnimationDuration?.(props.selected, clip.value) ?? 0;
			time.value = saved?.clip === clip.value ? Math.min(saved.time, duration.value) : 0;
			if (clip.value && saved) view?.PoseAnimation?.(props.selected, clip.value, time.value);
		};
		const preview = (): void => { view?.PoseAnimation?.(props.selected, clip.value, time.value); };
		const remember = (): void => { poses.set(poseKey(), { clip: clip.value, time: time.value }); };
		const tick = (now: number): void => {
			if (!playing.value) return;
			if (previousTime && duration.value > 0) {
				time.value = (time.value + (now - previousTime) / 1000) % duration.value;
				remember();
				preview();
			}
			previousTime = now;
			animationFrame = requestAnimationFrame(tick);
		};
		const play = (): void => {
			if (playing.value) { pause(); return; }
			if (!clip.value || duration.value <= 0) return;
			playing.value = true;
			previousTime = 0;
			animationFrame = requestAnimationFrame(tick);
		};
		let pendingFrame: boolean | undefined;
		const marks = (): FViewportMark[] => {
			try { return JSON.parse(props.marks) as FViewportMark[]; }
			catch { return []; }
		};
		const live = (): { poses: FLiveViewportPose[] | null; hideMissing: boolean } => {
			try {
				const value = JSON.parse(props.livePoses) as unknown;
				if (Array.isArray(value)) return { poses: value as FLiveViewportPose[], hideMissing: false };
				if (value && typeof value === "object" && Array.isArray((value as { poses?: unknown }).poses)) {
					const body = value as { poses: FLiveViewportPose[]; hideMissing?: unknown };
					return { poses: body.poses, hideMissing: body.hideMissing === true };
				}
			} catch { /* An unreadable overlay leaves the authored marks in place. */ }
			return { poses: null, hideMissing: false };
		};
		const shown = (): FViewportMark[] => {
			const overlay = live();
			return ApplyLiveMarks(marks(), overlay.poses, overlay.hideMissing);
		};
		const poseKey = (): string => {
			const model = marks().find((mark) => mark.Name === props.selected)?.Model;
			return JSON.stringify([props.selected, model?.RootUrl, model?.Filename]);
		};
		const configure = (): void => view?.Configure?.(props.selected, props.tool as FPreviewGizmoMode, props.space === "local", props.snap, snapOptions.value);
		const background = (): void => {
			if (!view || !canvas.value) return;
			if (!props.editorBackground) { view.Background?.(); return; }
			const style = getComputedStyle(canvas.value);
			view.Background?.([
				style.getPropertyValue("--viewport-sky").trim() || "#17212e",
				style.getPropertyValue("--viewport-ground").trim() || "#334155",
				style.getPropertyValue("--viewport-grid").trim() || "#9caab8",
			]);
		};
		const frame = (selectionOnly: boolean): void => {
			if (view) view.Frame?.(selectionOnly);
			else if (props.active) pendingFrame = selectionOnly;
		};
		const close = (): void => {
			pause();
			poses.clear();
			generation += 1;
			pendingFrame = undefined;
			cancel.cancelled = true;
			transformHint.value = "";
			view?.Stop();
			view = null;
			if (pendingCapture !== undefined) capture(pendingCapture);
			clips.value = [];
		};
		const open = (): void => {
			close();
			if (!props.active) {
				note.value = "";
				return;
			}
			const node = canvas.value;
			const svg = overlay.value;
			if (!node || !svg) return;
			const token = generation;
			cancel = { cancelled: false };
			const mine = cancel;
			note.value = "";
			void import("../../../Modules/SceneEdit/Source/EditorViewport").then(async ({ MountEditorViewport }) => {
				try {
					const next = await MountEditorViewport(node, marks(), undefined, mine, undefined, {
						Overlay: svg,
						Select: (name) => emit("select", name),
						Commit: (edit) => emit("transform", JSON.stringify(edit)),
						Feedback: (message) => { transformHint.value = message; },
						AnimationsChanged: () => refreshClips(),
					});
					if (token !== generation || mine.cancelled) {
						next.Stop();
						return;
					}
					view = next;
					view.Sync(shown());
					refreshClips();
					configure();
					background();
					if (pendingCapture !== undefined) capture(pendingCapture);
					if (pendingFrame !== undefined) {
						frame(pendingFrame);
						pendingFrame = undefined;
					}
				} catch {
					if (token === generation) {
						note.value = "Viewport did not start.";
						if (pendingCapture !== undefined) capture(pendingCapture);
					}
				}
			}, () => {
				if (token === generation) {
					note.value = "Viewport did not start.";
					if (pendingCapture !== undefined) capture(pendingCapture);
				}
			});
		};
		onMounted(() => {
			open();
			const root = canvas.value?.closest(".win-root");
			if (root) {
				theme = new MutationObserver(background);
				theme.observe(root, { attributes: true, attributeFilter: ["class", "style"] });
			}
		});
		watch(() => props.active, (active) => { if (!active) resetInteraction(); void open(); });
		watch(() => props.marks, () => view?.Sync(shown()));
		watch(() => props.livePoses, () => view?.Sync(shown()));
		watch(() => props.selected, () => refreshClips(true));
		watch(() => [props.selected, props.tool, props.space, props.snap, snapOptions.value], configure);
		watch(() => props.editorBackground, background);
		watch(() => props.mapCaptureRequest, (request) => {
			if (view || !props.active || note.value) capture(request);
			else pendingCapture = request;
		});
		watch(() => props.cameraRequest, (request) => frame(request.startsWith("selection:")));
		onBeforeUnmount(() => { resetInteraction(); theme?.disconnect(); close(); });
		return () => {
			const visible = marks();
			const selected = visible.find((mark) => mark.Name === props.selected);
			const limitation = selected && (props.tool === "scale" && selected.Size === undefined && selected.Scale === undefined
				? "Scale is available for boxes with editable dimensions."
				: props.tool === "rotate" && selected.CanRotate === false ? "This object’s rotation is fixed in its source." : "");
			return h("div", { class: "editor-viewport", "data-viewport-host": "true", style: { display: props.active ? undefined : "none" } }, [
			h("canvas", {
				class: "editor-viewport__canvas",
				"data-editor-viewport": "true",
				onPointerdownCapture: (event: PointerEvent) => { pointers.add(event.pointerId); syncInteraction(); },
				onPointerupCapture: endPointer,
				onPointercancelCapture: endPointer,
				onLostpointercapture: endPointer,
				onKeydownCapture: (event: KeyboardEvent) => { keys.add(event.code); syncInteraction(); },
				onKeyupCapture: (event: KeyboardEvent) => { keys.delete(event.code); syncInteraction(); },
				onBlur: resetInteraction,
				onWheelCapture: () => {
					clearTimeout(wheelIdle);
					wheelIdle = setTimeout(() => { wheelIdle = undefined; syncInteraction(); }, 200);
					syncInteraction();
				},
				"data-tool": props.tool,
				"data-space": props.space,
				tabindex: 0,
				"aria-label": "Scene view",
				ref: canvas,
				onPointerdown: (event: PointerEvent) => {
					if (event.button === 2) rightDown = { x: event.clientX, y: event.clientY };
				},
				onContextmenu: (event: MouseEvent) => {
					event.preventDefault();
					const start = rightDown;
					rightDown = undefined;
					if (event.altKey) return;
					if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 3) return;
					context.Open(event, Boolean(view?.Pick?.(event)), props.canPaste);
				},
				onKeydown: (event: KeyboardEvent) => {
					if (!props.active || event.defaultPrevented) return;
					const code = PhysicalCode(event);
					const map = ReadKeymap(props.keymap);
					if (Pressed(map, "toggle-snap", event)) { event.preventDefault(); emit("toggleSnap"); return; }
					if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
						const digits: Record<string, FPreviewGizmoMode> = { Digit1: "select", Digit2: "move", Digit3: "rotate", Digit4: "scale", Digit5: "freeflow" };
						const named = (["select", "move", "rotate", "scale", "freeflow"] as const).find((id) => Pressed(map, id, event));
						const tool = named ?? digits[code];
						if (tool && (props.tool !== "freeflow" || code.startsWith("Digit"))) {
							event.preventDefault(); emit("tool", tool); return;
						}
						if (Pressed(map, "cycle-tool", event) && props.tool !== "freeflow") {
							emit("tool", props.tool === "move" ? "rotate" : props.tool === "rotate" ? "scale" : "move");
							event.preventDefault(); return;
						}
					}
					if (code === "ContextMenu" || (event.shiftKey && code === "F10")) {
						context.Open(event, Boolean(props.selected), props.canPaste);
						return;
					}
					if (Pressed(map, "frame", event)) {
						event.preventDefault();
						frame(true);
						return;
					}
					if (Pressed(map, "redo", event) || ((event.ctrlKey || event.metaKey) && code === "KeyZ" && event.shiftKey)) {
						event.preventDefault(); emit("redo"); return;
					}
					if (Pressed(map, "undo", event)) { event.preventDefault(); emit("undo"); }
				},
			}),
			h("svg", { ref: overlay, class: "editor-viewport__gizmo", "aria-hidden": "true" }),
				props.active ? h("button", {
					type: "button", class: "win-button editor-viewport__add-entity", "data-add-entity": "viewport", "aria-haspopup": "menu",
					onClick: (event: MouseEvent) => context.Open(event, false, props.canPaste, false, true),
				}, EntityActionLabel()) : null,
				props.active && clips.value.length ? h("details", { class: "editor-viewport__animation" }, [
					h("summary", "Animation"),
					h("label", ["Clip ", h("select", { class: "win-textbox", "aria-label": "Animation clip", value: clip.value,
						onChange: (event: Event) => { pause(); clip.value = (event.target as HTMLSelectElement).value; time.value = 0; duration.value = view?.AnimationDuration?.(props.selected, clip.value) ?? 0; remember(); preview(); },
					}, clips.value.map((name) => h("option", { value: name }, name)))]),
					h("label", ["Time ", h("input", { type: "range", "aria-label": "Animation time", min: 0, max: duration.value, step: 0.01, value: time.value, disabled: duration.value <= 0,
						onInput: (event: Event) => { pause(); time.value = Number((event.target as HTMLInputElement).value); remember(); preview(); },
					}), ` ${time.value.toFixed(2)} / ${duration.value.toFixed(2)} s`]),
					h("button", { type: "button", class: "win-button", disabled: duration.value <= 0, onClick: play }, playing.value ? "Pause" : "Play"),
				]) : null,
				transformHint.value ? h("div", { class: "editor-viewport__transform-hint" }, transformHint.value) : null,
				props.active && props.tool === "freeflow" ? h("details", { class: "editor-viewport__snap" }, [
					h("summary", { title: "Shift+Tab toggles snapping" }, `Snapping ${props.snap ? "on" : "off"}`),
					h("label", [h("input", { type: "checkbox", checked: props.snap, onChange: () => emit("toggleSnap") }), " Enable snapping"]),
					h("label", ["Snap target ", h("select", {
						class: "win-textbox", value: snapOptions.value.Target,
						onChange: (event: Event) => { snapOptions.value = { ...snapOptions.value, Target: (event.target as HTMLSelectElement).value as FPreviewSnapTarget }; canvas.value?.focus(); },
					}, SnapTargets.map(([value, label]) => h("option", { value }, label)))]),
					...([["Absolute", "Absolute increment"], ["Rotate", "Affect rotation"], ["Scale", "Affect scale"]] as const)
						.filter(([key]) => key !== "Absolute" || snapOptions.value.Target === "increment")
						.map(([key, label]) => h("label", [
							h("input", { type: "checkbox", checked: snapOptions.value[key],
								onChange: (event: Event) => { snapOptions.value = { ...snapOptions.value, [key]: (event.target as HTMLInputElement).checked }; },
							}), ` ${label}`,
						])),
				]) : null,
				context.Render(),
				note.value || limitation ? h("p", { class: "editor-viewport__note", role: "status" }, note.value || limitation) : null,
			]);
		};
	},
});

export default ViewportHost;
</script>

<style>
.editor-viewport { position: relative; width: 100%; height: 100%; min-height: 0; }
.editor-viewport__canvas { width: 100%; height: 100%; display: block; }
.editor-viewport__canvas:focus { outline: none; }
.editor-viewport__gizmo { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.editor-viewport {
	--viewport-sky: color-mix(in srgb, var(--kit-surface, var(--face, #dbe4eb)) 80%, #9bbdde);
	--viewport-ground: color-mix(in srgb, var(--kit-panel, var(--face, #e5e5e5)) 80%, #adb9c3);
	--viewport-grid: #5f7185;
}
.tw-dark .editor-viewport {
	--viewport-sky: color-mix(in srgb, var(--kit-surface, #25272e) 80%, #0d1424);
	--viewport-ground: color-mix(in srgb, var(--kit-panel, #383d45) 78%, #536075);
	--viewport-grid: #c0cbd4;
}
.editor-viewport__add-entity { position: absolute; inset: 8px auto auto 8px; z-index: 2; }
.editor-viewport__snap { position: absolute; inset: 8px 8px auto auto; z-index: 2; padding: 4px 8px; border: 1px solid var(--kit-line, var(--shadow)); border-radius: 4px; background: var(--kit-panel, var(--face)); color: var(--kit-ink, var(--text)); }
.editor-viewport__snap summary { cursor: pointer; }
.editor-viewport__snap label { display: block; margin-block-start: 4px; }
.editor-viewport__animation { position: absolute; inset: auto 8px 8px auto; z-index: 2; box-sizing: border-box; max-width: calc(100% - 16px); max-height: calc(100% - 16px); overflow: auto; padding: 4px 8px; border: 1px solid var(--kit-line, var(--shadow)); border-radius: 4px; background: var(--kit-panel, var(--face)); color: var(--kit-ink, var(--text)); }
.editor-viewport__animation label { display: block; margin-block-start: 4px; }
.editor-viewport__animation :is(summary, button, select, input):focus-visible { outline: 2px solid var(--kit-ink, var(--text, #000)); outline-offset: 2px; }
.editor-viewport__transform-hint { position: absolute; inset: auto auto 8px 8px; padding: 4px 8px; background: var(--kit-panel, var(--face)); color: var(--kit-ink, var(--text)); pointer-events: none; }
.editor-viewport__note { position: absolute; left: 8px; bottom: 8px; margin: 0; }
</style>
