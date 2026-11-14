// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { MountEditorViewport, type ViewportMark, type ViewportRenderer, type ViewportScene } from "../../../Modules/SceneEdit/Source/EditorViewport";

const Marks: ViewportMark[] = [
	{ Name: "Lamp", X: 0, Y: 1, Z: 0 },
	{ Name: "Camera", X: 2, Y: 3, Z: 4 },
];

function Harness(width = 320, height = 180) {
	const canvas = { clientWidth: width, clientHeight: height } as HTMLCanvasElement;
	const spawned: { id: number; kind: string; pose: readonly number[]; color: readonly number[]; }[] = [];
	const posed: { id: number; pose: readonly number[]; }[] = [];
	const removed: number[] = [];
	let cleared = 0;
	let disposed = 0;
	let resized: number[][] = [];
	let aspects: number[] = [];
	const seen = { camera: [] as readonly number[] };
	let rendered = 0;
	const scene: ViewportScene = {
		PoseCamera(pose) { seen.camera = pose; },
		SetAspect(aspect) { aspects.push(aspect); },
		Spawn(id, shape, pose, color) { spawned.push({ id, kind: shape.Kind, pose, color }); },
		SetPose(id, pose) { posed.push({ id, pose }); },
		Remove(id) { removed.push(id); },
		Clear() { cleared += 1; },
	};
	const renderer: ViewportRenderer = {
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
		mount(marks: readonly ViewportMark[] = Marks, cancel?: { cancelled: boolean; }) {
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

	it("skips a hidden canvas and discards a cancelled open", async () => {
		const hidden = Harness(0, 0);
		const view = await hidden.mount([{ Name: "Only", X: 1, Y: 2, Z: 3 }]);
		expect(hidden.resized).toEqual([]);
		hidden.run();
		expect(hidden.rendered).toBe(0);
		view.Stop();
		const cancel = { cancelled: false };
		let release: (renderer: ViewportRenderer) => void = () => {};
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
});
