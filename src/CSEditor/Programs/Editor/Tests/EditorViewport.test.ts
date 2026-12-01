// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
// Load the real gizmo and its renderer imports before the timed viewport assertions.
import "../../../Modules/SceneEdit/Source/PreviewGizmo";
import type { CsModel } from "../../../../CSEngine/Modules/Engine/CSRender/Source/CsModels";
import { DisposeEditorModel, EditorModelUrl } from "../../../Modules/SceneEdit/Source/EditorModel";
import { MountEditorViewport, type FViewportMark, type IViewportRenderer, type IViewportScene } from "../../../Modules/SceneEdit/Source/EditorViewport";

const Marks: FViewportMark[] = [
	{ Name: "Lamp", X: 0, Y: 1, Z: 0 },
	{ Name: "Camera", X: 2, Y: 3, Z: 4 },
];

function Harness(width = 320, height = 180) {
	const canvas = { clientWidth: width, clientHeight: height } as HTMLCanvasElement;
	const spawned: { id: number; kind: string; size: readonly number[] | number; pose: readonly number[]; color: readonly number[]; }[] = [];
	const posed: { id: number; pose: readonly number[]; }[] = [];
	const removed: number[] = [];
	let cleared = 0;
	let disposed = 0;
	const resized: number[][] = [];
	const aspects: number[] = [];
	const seen = { camera: [] as readonly number[] };
	let rendered = 0;
	const scene: IViewportScene = {
		PoseCamera(pose) { seen.camera = pose; },
		SetAspect(aspect) { aspects.push(aspect); },
	Spawn(id, shape, pose, color) {
			spawned.push({
				id,
				kind: shape.Kind,
				size: "Size" in shape ? [...shape.Size]
					: "Vertices" in shape ? [...shape.Vertices]
					: "Radius" in shape ? shape.Radius * 2 : shape.Diameter,
				pose,
				color,
			});
		},
		SetPose(id, pose) { posed.push({ id, pose }); },
		Remove(id) { removed.push(id); },
		Clear() { cleared += 1; },
	};
	const renderer: IViewportRenderer = {
		Resize(w, h, ratio) { resized.push([w, h, ratio]); },
		Render() { rendered += 1; },
		Dispose() { disposed += 1; },
	};
	let draw: (() => void) | null = null;
	let disconnected = 0;
	return {
		canvas, spawned, posed, removed, seen,
		get cleared() { return cleared; },
		get disposed() { return disposed; },
		get resized() { return resized; },
		get aspects() { return aspects; },
		get rendered() { return rendered; },
		get disconnected() { return disconnected; },
		run: () => draw?.(),
		mount(marks: readonly FViewportMark[] = Marks, cancel?: { cancelled: boolean; }) {
			return MountEditorViewport(canvas, marks, {
				Create: async () => renderer,
				Scene: () => scene,
			}, cancel, {
				observe: () => ({ disconnect: () => { disconnected += 1; } }),
				frame: (next) => { draw = next; return 7; },
				cancelFrame: () => { draw = null; },
				ratio: () => 2,
			});
		},
	};
}

describe("editor viewport", () => {
	it("keeps restored animated bounds when a model finishes loading", async () => {
		let resolveModel!: (model: CsModel) => void;
		const canvas = document.createElement("canvas");
		Object.defineProperties(canvas, { clientWidth: { value: 320 }, clientHeight: { value: 180 } });
		canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 180, right: 320, bottom: 180, x: 0, y: 0, toJSON() {} });
		const overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg");
		const scene: IViewportScene = { PoseCamera() {}, SetAspect() {}, Spawn() {}, SetPose() {}, Remove() {}, Clear() {}, SpawnModel() {}, Animate() {},
			LocalBounds: () => ({ Center: [3, 0, 0], Size: [1, 1, 1] }) };
		const renderer: IViewportRenderer = { Resize() {}, Render() {}, Dispose() {}, LoadModel: () => new Promise((resolve) => { resolveModel = resolve; }),
			ModelBounds: () => ({ Center: [0, 0, 0], Size: [1, 1, 1] }) };
		const mark: FViewportMark = { Name: "A", X: 0, Y: 0, Z: 0, Model: { RootUrl: "Content/", Filename: "a.gltf" } };
		let restoredOutline = "";
		const view = await MountEditorViewport(canvas, [mark], { Create: async () => renderer, Scene: () => scene }, undefined,
			{ observe: () => ({ disconnect() {} }), frame: () => 1, cancelFrame() {} },
			{ Overlay: overlay, Select() {}, Commit() {}, AnimationsChanged() {
				if (view.PoseAnimation?.("A", "Travel", 0.5)) restoredOutline = overlay.innerHTML;
			} });
		view.Configure?.("A", "select", false);
		view.Orbit(0.1, 0);
		resolveModel({ Root: { traverse() {} }, Animations: [{ name: "Travel", duration: 1 }] } as unknown as CsModel);
		await Promise.resolve();
		expect(restoredOutline).toContain("data-preview-selection");
		expect(overlay.innerHTML).toBe(restoredOutline);
		view.Stop();
	});
	it("previews loaded animation clips only on their own live model", async () => {
		const pending: ((model: CsModel) => void)[] = [];
		const scene: IViewportScene = { PoseCamera() {}, SetAspect() {}, Spawn() {}, SetPose() {}, Remove() {}, Clear() {}, SpawnModel: vi.fn(), Animate: vi.fn() };
		const renderer: IViewportRenderer = { Resize() {}, Render() {}, Dispose() {}, LoadModel: () => new Promise((resolve) => pending.push(resolve)) };
		const canvas = document.createElement("canvas");
		Object.defineProperties(canvas, { clientWidth: { value: 320 }, clientHeight: { value: 180 } });
		const changed = vi.fn();
		const model = { Root: { traverse() {} }, Animations: [{ name: "Travel", duration: 2 }] } as unknown as CsModel;
		const mark: FViewportMark = { Name: "A", X: 0, Y: 0, Z: 0, Model: { RootUrl: "Content/", Filename: "a.gltf" } };
		const view = await MountEditorViewport(canvas, [mark, { ...mark, Name: "B" }], { Create: async () => renderer, Scene: () => scene }, undefined,
			{ observe: () => ({ disconnect() {} }), frame: () => 1, cancelFrame() {} },
			{ Overlay: document.createElementNS("http://www.w3.org/2000/svg", "svg"), Select() {}, Commit() {}, AnimationsChanged: changed });
		expect(view.PoseAnimation?.("A", "Travel", 0.25)).toBe(false);
		pending[0]!(model); await Promise.resolve();
		expect(changed).toHaveBeenCalledTimes(1);
		expect(view.AnimationClips?.("A")).toEqual(["Travel"]);
		expect(view.AnimationDuration?.("A", "Travel")).toBe(2);
		expect(view.AnimationDuration?.("B", "Travel")).toBeNull();
		expect(view.AnimationDuration?.("A", "Missing")).toBeNull();
		expect(view.PoseAnimation?.("A", "Travel", 0.25)).toBe(true);
		expect(scene.Animate).toHaveBeenCalledWith(1, "Travel", 0.25, false);
		expect(view.PoseAnimation?.("B", "Travel", 0.5)).toBe(false);
		expect(view.PoseAnimation?.("A", "Missing", 0)).toBe(false);
		expect(view.PoseAnimation?.("A", "Travel", NaN)).toBe(false);
		view.Sync([{ ...mark, Model: { RootUrl: "Content/", Filename: "b.gltf" } }]);
		expect(changed).toHaveBeenCalledTimes(2);
		expect(view.AnimationClips?.("A")).toEqual([]);
		expect(view.AnimationDuration?.("A", "Travel")).toBeNull();
		expect(view.PoseAnimation?.("A", "Travel", 0.5)).toBe(false);
		view.Stop();
		pending[1]!(model); pending[2]!(model); await Promise.resolve();
		expect(view.AnimationClips?.("A")).toEqual([]);
		expect(scene.Animate).toHaveBeenCalledTimes(1);
	});
	it("restricts model references to project Content", () => {
		expect(EditorModelUrl("Content/Models/", "my mesh.gltf")).toBe("/cse-assets/Models/my%20mesh.gltf");
		for (const [root, file] of [["/", "file.glb"], ["Content/../Source/", "a.glb"], ["Content/", "a%2fb.gltf"], ["https://example/", "a.glb"]]) {
			expect(EditorModelUrl(root!, file!)).toBeNull();
		}
	});

	it("releases shared imported geometry, materials and textures once", () => {
		const texture = { isTexture: true, dispose: vi.fn() };
		const material = { map: texture, dispose: vi.fn() };
		const geometry = { dispose: vi.fn() };
		const mesh = { isMesh: true, geometry, material };
		const model = { Root: { traverse(visitor: (node: unknown) => void) { visitor(mesh); visitor(mesh); } }, Animations: [] } as unknown as CsModel;
		DisposeEditorModel(model);
		expect([geometry.dispose, material.dispose, texture.dispose].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1]);
	});

	it("applies the latest pose to a loaded model and discards a removed load", async () => {
		const pending: ((value: CsModel) => void)[] = [];
		const scene: IViewportScene = { PoseCamera: vi.fn(), SetAspect() {}, Spawn() {}, SetPose: vi.fn(), Remove: vi.fn(), Clear() {}, SpawnModel: vi.fn(), SetModelScale: vi.fn() };
		const renderer: IViewportRenderer = { Resize() {}, Render() {}, Dispose() {}, LoadModel: () => new Promise((resolve) => pending.push(resolve)), ModelBounds: () => ({ Center: [0, 5, 0], Size: [2, 10, 2] }) };
		const canvas = { clientWidth: 320, clientHeight: 180 } as HTMLCanvasElement;
		const model = { Root: { traverse() {} }, Animations: [] } as unknown as CsModel;
		const first: FViewportMark = { Name: "Model", X: 1, Y: 2, Z: 3, Model: { RootUrl: "Content/", Filename: "a.gltf" } };
		const view = await MountEditorViewport(canvas, [first], { Create: async () => renderer, Scene: () => scene }, undefined,
			{ observe: () => ({ disconnect() {} }), frame: () => 1, cancelFrame() {} });
		view.Sync([{ ...first, X: 8, Scale: [2, 3, 4] }]);
		const initial = vi.mocked(scene.PoseCamera).mock.lastCall![0];
		pending[0]!(model); await Promise.resolve();
		expect(scene.SpawnModel).toHaveBeenCalledWith(1, model, [8, 2, 3, 0, 0, 0, 1], [2, 3, 4]);
		expect(vi.mocked(scene.PoseCamera).mock.lastCall![0]).not.toEqual(initial);
		view.Sync([{ ...first, Scale: [3, 4, 5] }]);
		expect(scene.SetModelScale).toHaveBeenCalledWith(1, [3, 4, 5]);
		expect(pending).toHaveLength(1);
		view.Sync([{ ...first, Model: { RootUrl: "Content/", Filename: "b.gltf" } }]);
		view.Sync([]); pending[1]!(model); await Promise.resolve();
		expect(scene.SpawnModel).toHaveBeenCalledTimes(1);
		view.Stop();
	});
	it("spawns session entities, resizes, and stops once", async () => {
		const rig = Harness();
		const view = await rig.mount();
		expect(rig.spawned.map((item) => item.kind)).toEqual(["Box", "Sphere"]);
		expect(rig.spawned[0]?.pose.slice(0, 3)).toEqual([0, 1, 0]);
		expect(rig.spawned[1]?.pose.slice(0, 3)).toEqual([2, 3, 4]);
		expect(rig.spawned[0]?.color).not.toEqual(rig.spawned[1]?.color);
		expect(rig.seen.camera[1]).toBeGreaterThan(1);
		expect(rig.resized).toEqual([[320, 180, 2]]);
		expect(rig.aspects).toEqual([320 / 180]);
		view.Sync([{ Name: "Lamp", X: 5, Y: 1, Z: 0 }]);
		expect(rig.posed.at(-1)?.pose.slice(0, 3)).toEqual([5, 1, 0]);
		expect(rig.removed).toEqual([2]);
		rig.run();
		expect(rig.rendered).toBe(1);
		view.Stop();
		view.Stop();
		expect(rig.cleared).toBe(1);
		expect(rig.disposed).toBe(1);
		expect(rig.disconnected).toBe(1);
		rig.run();
		expect(rig.rendered).toBe(1);
	});

	it("renders and updates literal triangle geometry", async () => {
		const rig = Harness();
		const vertices = [0, 0, 0, 2, 0, 0, 0, 3, 0];
		const mark: FViewportMark = { Name: "Triangle", X: 0, Y: 0, Z: 0, Triangles: vertices };
		const view = await rig.mount([mark]);
		expect(rig.spawned[0]).toMatchObject({ kind: "Triangles", size: vertices });
		view.Sync([{ ...mark, Triangles: [0, 0, 0, 4, 0, 0, 0, 3, 0] }]);
		expect(rig.spawned.at(-1)).toMatchObject({ kind: "Triangles", size: [0, 0, 0, 4, 0, 0, 0, 3, 0] });
		view.Sync([{ ...mark, Color: [1, 0, 1] }]);
		expect(rig.spawned.at(-1)).toMatchObject({ kind: "Triangles", color: [1, 0, 1] });
		view.Stop();
	});

	it("spawns a recorded box instead of a parity placeholder", async () => {
		const rig = Harness();
		await rig.mount([{ Name: "Floor", X: 0, Y: -0.5, Z: 0, Size: [26, 1, 26], Color: [0.2, 0.3, 0.4] }]);
		expect(rig.spawned[0]).toMatchObject({ kind: "Box", size: [26, 1, 26], color: [0.2, 0.3, 0.4] });
	});

	it("skips a hidden canvas and discards a cancelled open", async () => {
		const hidden = Harness(0, 0);
		const view = await hidden.mount([{ Name: "Only", X: 1, Y: 2, Z: 3 }]);
		expect(hidden.resized).toEqual([]);
		hidden.run();
		expect(hidden.rendered).toBe(0);
		view.Stop();
		const cancel = { cancelled: false };
		let release: (renderer: IViewportRenderer) => void = () => {};
		const pending = MountEditorViewport(hidden.canvas, [], {
			Create: () => new Promise((resolve) => { release = resolve; }),
			Scene: () => { throw new Error("scene should not be created"); },
		}, cancel, { frame: () => 1, cancelFrame: () => {}, observe: () => ({ disconnect() {} }) });
		cancel.cancelled = true;
		let disposed = 0;
		release({ Resize() {}, Render() {}, Dispose() { disposed += 1; } });
		const late = await pending;
		expect(disposed).toBe(1);
		late.Stop();
		expect(disposed).toBe(1);
	});

	it("cancels the frame and disposes the view that finishes after leaving", async () => {
		const frames: number[] = [];
		const cancelled: number[] = [];
		let nextFrame = 1;
		const canvas = { clientWidth: 320, clientHeight: 180 } as HTMLCanvasElement;
		let disposed = 0;
		let cleared = 0;
		const scene: IViewportScene = {
			PoseCamera() {},
			SetAspect() {},
			Spawn() {},
			SetPose() {},
			Remove() {},
			Clear() { cleared += 1; },
		};
		const first = await MountEditorViewport(canvas, Marks, {
			Create: async () => ({ Resize() {}, Render() {}, Dispose() { disposed += 1; } }),
			Scene: () => scene,
		}, undefined, {
			observe: () => ({ disconnect() {} }),
			frame: () => {
				const id = nextFrame;
				nextFrame += 1;
				frames.push(id);
				return id;
			},
			cancelFrame: (id) => { cancelled.push(id); },
			ratio: () => 1,
		});
		expect(frames).toEqual([1]);
		first.Stop();
		expect(cancelled).toEqual([1]);
		expect(disposed).toBe(1);
		expect(cleared).toBe(1);
		const cancel = { cancelled: false };
		let release: (renderer: IViewportRenderer) => void = () => {};
		let lateDisposed = 0;
		let lateFrames = 0;
		const pending = MountEditorViewport(canvas, Marks, {
			Create: () => new Promise((resolve) => { release = resolve; }),
			Scene: () => { throw new Error("a cancelled open must not keep a scene"); },
		}, cancel, {
			frame: () => { lateFrames += 1; return 9; },
			cancelFrame: () => { lateFrames -= 1; },
			observe: () => ({ disconnect() {} }),
		});
		cancel.cancelled = true;
		release({ Resize() {}, Render() {}, Dispose() { lateDisposed += 1; } });
		const late = await pending;
		expect(lateDisposed).toBe(1);
		expect(lateFrames).toBe(0);
		late.Stop();
		expect(lateDisposed).toBe(1);
		expect(disposed).toBe(1);
	});

	it("discards a scene created after leaving the viewport without starting any rendering", async () => {
		const cancel = { cancelled: false };
		const renderer: IViewportRenderer = { Resize: vi.fn(), Render: vi.fn(), Dispose: vi.fn() };
		const scene: IViewportScene = {
			PoseCamera: vi.fn(), SetAspect: vi.fn(), Spawn: vi.fn(), SetPose: vi.fn(),
			Remove: vi.fn(), Clear: vi.fn(), DisposeGrid: vi.fn(),
		};
		let release!: (scene: IViewportScene) => void;
		const sceneStarted = new Promise<IViewportScene>((resolve) => { release = resolve; });
		const createScene = vi.fn(() => sceneStarted);
		const frame = vi.fn(() => 1);
		const observe = vi.fn(() => ({ disconnect: vi.fn() }));
		const pending = MountEditorViewport(Harness().canvas, Marks, {
			Create: async () => renderer, Scene: createScene,
		}, cancel, { frame, cancelFrame: vi.fn(), observe });
		await Promise.resolve();
		expect(createScene).toHaveBeenCalledOnce();
		cancel.cancelled = true;
		release(scene);
		const late = await pending;
		expect(scene.Spawn).not.toHaveBeenCalled();
		expect(renderer.Resize).not.toHaveBeenCalled();
		expect(frame).not.toHaveBeenCalled();
		expect(observe).not.toHaveBeenCalled();
		expect(scene.DisposeGrid).toHaveBeenCalledOnce();
		expect(scene.Clear).toHaveBeenCalledOnce();
		expect(renderer.Dispose).toHaveBeenCalledOnce();
		late.Stop();
		expect(renderer.Dispose).toHaveBeenCalledOnce();
	});

	it("disposes the renderer if asynchronous scene creation fails", async () => {
		const renderer: IViewportRenderer = { Resize: vi.fn(), Render: vi.fn(), Dispose: vi.fn() };
		const frame = vi.fn(() => 1);
		const observe = vi.fn(() => ({ disconnect: vi.fn() }));
		await expect(MountEditorViewport(Harness().canvas, Marks, {
			Create: async () => renderer, Scene: async () => { throw new Error("scene failed"); },
		}, undefined, { frame, cancelFrame: vi.fn(), observe })).rejects.toThrow("scene failed");
		expect(renderer.Dispose).toHaveBeenCalledOnce();
		expect(frame).not.toHaveBeenCalled();
		expect(observe).not.toHaveBeenCalled();
	});


	it("orbits, pans and zooms without dropping the turn on sync", async () => {
		const rig = Harness();
		const view = await rig.mount();
		const framed = [...rig.seen.camera];
		const span = (pose: readonly number[]): number => Math.hypot((pose[0] ?? 0) - 1, (pose[1] ?? 0) - 2, (pose[2] ?? 0) - 2);
		view.Orbit(0.4, 0);
		expect(rig.seen.camera[0]).not.toBeCloseTo(framed[0] ?? 0);
		const turned = [...rig.seen.camera];
		view.Sync(Marks);
		expect(rig.seen.camera[0]).toBeCloseTo(turned[0] ?? 0);
		view.Zoom(0.5);
		expect(span(rig.seen.camera)).toBeLessThan(span(turned) * 0.6);
		const zoomed = [...rig.seen.camera];
		view.Pan(1, 0);
		expect(rig.seen.camera[0]).not.toBeCloseTo(zoomed[0] ?? 0);
		view.Stop();
		const stopped = [...rig.seen.camera];
		view.Orbit(1, 1);
		expect(rig.seen.camera[0]).toBeCloseTo(stopped[0] ?? 0);
	});

	it("turns the camera from a drag and a key, then drops those listeners", async () => {
		const handlers = new Map<string, (event: Event) => void>();
		const canvas = {
			clientWidth: 200,
			clientHeight: 100,
			addEventListener(type: string, fn: (event: Event) => void): void { handlers.set(type, fn); },
			removeEventListener(type: string): void { handlers.delete(type); },
			setPointerCapture(): void {},
		} as unknown as HTMLCanvasElement;
		const seen = { camera: [] as readonly number[] };
		const view = await MountEditorViewport(canvas, Marks, {
			Create: async () => ({ Resize() {}, Render() {}, Dispose() {} }),
			Scene: () => ({
				PoseCamera(pose) { seen.camera = pose; },
				SetAspect() {},
				Spawn() {},
				SetPose() {},
				Remove() {},
				Clear() {},
			}),
		}, undefined, { observe: () => ({ disconnect() {} }), frame: () => 1, cancelFrame() {}, ratio: () => 1 });
		const start = seen.camera[0] ?? 0;
		handlers.get("pointerdown")?.(new PointerEvent("pointerdown", { button: 0, clientX: 0, clientY: 0 }));
		handlers.get("pointermove")?.(new PointerEvent("pointermove", { clientX: 40, clientY: 0 }));
		expect(seen.camera[0]).not.toBeCloseTo(start);
		const dragged = seen.camera[0] ?? 0;
		handlers.get("keydown")?.(new KeyboardEvent("keydown", { key: "+" }));
		expect(seen.camera[0]).not.toBeCloseTo(dragged);
		view.Stop();
		expect(handlers.size).toBe(0);
	});
});
