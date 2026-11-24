import { Color, Vector3 } from "three/webgpu";
import { expect, it, vi } from "vitest";
import { CaptureMapProbeCube } from "../../../../CSEngine/Modules/Editor/LightBaker/Source/CaptureMapProbe.ts";

it("stops before submitting the next cube face when cancelled at a yield", async () => {
	const abort = new AbortController();
	const reason = new Error("Viewport became busy");
	const render = vi.fn();
	const read = vi.fn(async () => new Uint8Array(4));
	const renderer = {
		autoClear: false,
		getRenderTarget: () => null,
		getActiveCubeFace: () => 0,
		getActiveMipmapLevel: () => 0,
		getClearColor: (target: Color) => target,
		getClearAlpha: () => 1,
		setClearColor: vi.fn(),
		setRenderTarget: vi.fn(),
		render,
		readRenderTargetPixelsAsync: read,
	};
	const yieldCapture = vi.fn(async () => {
		expect(read).toHaveBeenCalledTimes(2);
		abort.abort(reason);
	});
	await expect(CaptureMapProbeCube(renderer, {
		Positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
		Indices: new Uint32Array([0, 1, 2]),
	}, new Color(), { position: new Vector3(), size: 1, near: 0.05, far: 8, bottomUp: false },
	abort.signal, yieldCapture)).rejects.toBe(reason);
	expect(yieldCapture).toHaveBeenCalledOnce();
	expect(render).toHaveBeenCalledTimes(2);
	expect(renderer.setRenderTarget).toHaveBeenLastCalledWith(null, 0, 0);
	expect(renderer.autoClear).toBe(false);
});
