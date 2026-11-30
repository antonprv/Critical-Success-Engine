// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import WebGPUBackend from "three/src/renderers/webgpu/WebGPUBackend.js";
import WebGLBackend from "three/src/renderers/webgl-fallback/WebGLBackend.js";
import { CsRenderer } from "../Source/Index";

describe( "WebGPU device initialization", () => {
	it( "rejects desktop device init failure without WebGL fallback", async () => {
		const failure = new Error( "WebGPU device initialization failed" );
		const init = vi.spyOn( WebGPUBackend.prototype, "init" )
			.mockRejectedValue( failure );
		const fallback = vi.spyOn( WebGLBackend.prototype, "init" )
			.mockRejectedValue( new Error( "unexpected WebGL fallback" ) );
		const canvas = { width: 16, height: 16 } as OffscreenCanvas;

		await expect( CsRenderer.Create( canvas, {
			RequireWebGPU: true,
			Backend: "webgl2",
			Gpu: { requestAdapter: async () => ( {} ) },
		} ) ).rejects.toBe( failure );
		expect( init ).toHaveBeenCalledTimes( 1 );
		expect( fallback ).not.toHaveBeenCalled();
	} );

	it( "still tries WebGL when WebGPU init fails in the browser", async () => {
		const failure = new Error( "WebGL fallback reached" );
		const init = vi.spyOn( WebGPUBackend.prototype, "init" )
			.mockRejectedValue( new Error( "WebGPU unavailable" ) );
		const fallback = vi.spyOn( WebGLBackend.prototype, "init" )
			.mockRejectedValue( failure );
		const canvas = { width: 16, height: 16 } as OffscreenCanvas;

		await expect( CsRenderer.Create( canvas, {
			Gpu: { requestAdapter: async () => ( {} ) },
		} ) ).rejects.toBe( failure );
		expect( init ).toHaveBeenCalledTimes( 1 );
		expect( fallback ).toHaveBeenCalledTimes( 1 );
	} );
} );
