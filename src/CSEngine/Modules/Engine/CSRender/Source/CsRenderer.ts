// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { WebGPURenderer } from "three/webgpu";
import {
	ChooseBackend,
	type BackendChoice,
	type CsBackend,
	type GpuLike,
} from "./Backend";
import type { CsScene } from "./CsScene";

/** The part of three.js's renderer CSRender drives (tests stand in for it). */
export interface RendererLike {
	init(): Promise<unknown>;
	setPixelRatio( ratio: number ): void;
	setSize( width: number, height: number, updateStyle?: boolean ): void;
	render( scene: unknown, camera: unknown ): void;
	compileAsync(
		object: unknown,
		camera: unknown,
		scene: unknown,
	): Promise<void>;
	dispose(): void;
	readonly info: { render: { drawCalls: number; triangles: number; }; };
	readonly backend: {
		readonly gl?: WebGL2RenderingContext;
		readonly device?: { queue: { onSubmittedWorkDone(): Promise<void>; }; };
	};
}

export interface CsRendererOptions {
	Backend?: BackendChoice;
	Antialias?: boolean;
	/** `navigator.gpu` (tests give another). */
	Gpu?: GpuLike | undefined;
	/** Makes three.js's renderer (tests make a stand-in). */
	Make?: ( parameters: Record<string, unknown> ) => RendererLike;
}

/**
 * CSRender's renderer: three.js's WebGPURenderer on a canvas (an
 * OffscreenCanvas in the render worker), on WebGPU or WebGL2. It also keeps
 * count of the frames still running on the GPU, so a loop that draws as fast
 * as it can never piles commands up faster than the GPU runs them: a fence
 * per frame on WebGL2, the queue's submitted work on WebGPU - never a
 * blocking read.
 */
export class CsRenderer {
	private readonly _gl: WebGL2RenderingContext | null;

	private readonly _fences: WebGLSync[] = [];

	/** WebGPU: frames submitted and not yet done. */
	private _submitted = 0;

	private constructor(
		private readonly _three: RendererLike,
		public readonly Backend: CsBackend,
	) {
		this._gl = _three.backend.gl ?? null;
	}

	public static async Create(
		canvas: OffscreenCanvas | HTMLCanvasElement,
		options: CsRendererOptions = {},
	): Promise<CsRenderer> {
		const backend = await ChooseBackend(
			options.Backend ?? "auto",
			"Gpu" in options ? options.Gpu : undefined,
		);
		const make = options.Make
			?? ( ( parameters ) => new WebGPURenderer(
				parameters,
			) as unknown as RendererLike );
		const three = make( {
			canvas,
			antialias: options.Antialias ?? false,
			forceWebGL: backend === "WebGL2",
		} );

		await three.init();
		return new CsRenderer( three, backend );
	}

	/** The canvas's size in CSS pixels and the device's pixel ratio. */
	public Resize( width: number, height: number, ratio: number ): void {
		this._three.setPixelRatio( ratio );
		// an OffscreenCanvas has no style to change
		this._three.setSize( width, height, false );
	}

	/**
	 * Compiles an object's material for a scene (in parallel where the GPU
	 * can: KHR_parallel_shader_compile on WebGL2), without drawing it.
	 */
	public Compile( object: unknown, scene: CsScene ): Promise<void> {
		return this._three.compileAsync( object, scene.Camera, scene.Scene );
	}

	public Render( scene: CsScene ): void {
		this._three.render( scene.Scene, scene.Camera );
		this.Fence();
	}

	/** The last frame's draw calls and triangles. */
	public get Info(): { Draws: number; Triangles: number; } {
		const { drawCalls, triangles } = this._three.info.render;

		return { Draws: drawCalls, Triangles: triangles };
	}

	/** Whether `max` frames or more are still running on the GPU. */
	public GpuBusy( max: number ): boolean {
		const gl = this._gl;

		if ( gl ) {
			while ( this._fences.length > 0
				&& gl.getSyncParameter( this._fences[0]!, gl.SYNC_STATUS )
					=== gl.SIGNALED ) {
				gl.deleteSync( this._fences.shift()! );
			}
			return this._fences.length >= max;
		}
		return this._submitted >= max;
	}

	public Dispose(): void {
		for ( const fence of this._fences.splice( 0 ) ) {
			this._gl!.deleteSync( fence );
		}
		this._three.dispose();
	}

	/** Marks the end of a frame's GPU work. */
	private Fence(): void {
		const gl = this._gl;

		if ( gl ) {
			const fence = gl.fenceSync( gl.SYNC_GPU_COMMANDS_COMPLETE, 0 );

			if ( fence ) {
				this._fences.push( fence );
				gl.flush();
			}
			return;
		}
		const queue = this._three.backend.device?.queue;

		if ( queue ) {
			this._submitted++;
			void queue.onSubmittedWorkDone().finally( () => {
				this._submitted--;
			} );
		}
	}
}
