// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CsRenderer } from "@cse/render";
import { Trace } from "../../Engine/Diagnostics/Trace";

/** Associates GPU query results with the frame start in the CPU trace. */
export class CsrGpuTiming {
	public constructor( private readonly _renderer: Pick<
		CsRenderer, "MeasureGpu" | "Frame" | "GpuFrames"
	> ) {
	}

	/** r.GpuTime: whether the GPU's frame times go into the trace. */
	private _enabled = false;

	/** When each frame measured on the GPU began here, by three.js's number. */
	private readonly _gpuStarts = new Map<number, number>();

	private _resolving = false;

	public SetEnabled( on: boolean ): void {
		this._enabled = this._renderer.MeasureGpu( on );
		this._gpuStarts.clear();
	}

	/**
	 * Every 16 frames, the GPU's times of those drawn so far, each a "gpu"
	 * span from its frame's start (one read at a time; a frame whose time
	 * never comes is dropped).
	 */
	public RecordFrame( start: number ): void {
		if ( !this._enabled ) {
			return;
		}
		this._gpuStarts.set( this._renderer.Frame, start );
		if ( this._gpuStarts.size < 16 || this._resolving ) {
			return;
		}
		this._resolving = true;
		void this._renderer.GpuFrames().then( ( frames ) => {
			for ( const [ frame, ms ] of frames ) {
				const at = this._gpuStarts.get( frame );

				if ( at !== undefined ) {
					Trace.Span( "gpu", at, at + ms );
					this._gpuStarts.delete( frame );
				}
			}
			if ( this._gpuStarts.size > 256 ) {
				this._gpuStarts.clear();
			}
		} )
			.finally( () => {
				this._resolving = false;
			} );
	}
}
