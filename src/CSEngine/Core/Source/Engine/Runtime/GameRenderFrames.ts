// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSBufferPool } from "../../Workers/Common/BufferPool";
import {
	CAMERA_STRIDE, TRANSFORM_STRIDE,
} from "../../Workers/Protocol/TransformProtocol";
import type { CSEntityWorld } from "../Core/EntityWorld";
import { PoseStride } from "../Core/TransformStore";
import type { CSRenderService } from "../Services/RenderService";
import type { CSSdfService } from "../Services/SdfService";

/** Where the SDF worker meshes without a camera: the origin. */
const NoCameraPose = [ 0, 0, 0, 0, 0, 0, 1 ] as const;

/** Frame buffers kept for reuse: the renderer has two frames out at most. */
const FramePoolSize = 8;

/** The size of a frame buffer with the camera alone. */
const CameraFrameBytes = CAMERA_STRIDE * 8;

/** The least a frame buffer with poses has (smaller ones: the camera's). */
const FrameBytes = 64 * TRANSFORM_STRIDE * 8;

/** Writes pose deltas and sends frames over the render service. */
export class CSGameRenderFrames {
	public constructor(
		private readonly _world: CSEntityWorld,
		private readonly _render: CSRenderService,
		private readonly _sdf: CSSdfService,
	) {
	}

	/**
	 * The frame for the renderer: the poses that changed since the last one
	 * (an entity standing still costs nothing here or there) and the camera.
	 */
	public PostFrame(
		frameId: number, at: number, physicsEpoch: number | undefined,
		rawAt: number | null, sdfEpoch: number, sdfAt: number | null,
		paused: boolean,
	): void {
		const world = this._world;
		const renderCount = world.RenderCount;
		const pose = this._pose;
		// room for every renderable and the camera: a buffer the renderer gave
		// back, else a new one (none is made once the pool has them)
		let buffer = this._framePool.Take(
			( renderCount * TRANSFORM_STRIDE + CAMERA_STRIDE ) * 8,
		);
		const frame = new Float64Array( buffer );
		const { Poses: poses, Sent: sent, Interpolated: interpolated,
			History: histories, HistorySlots: historySlots }
			= world.Poses;
		const slots = world.RenderSlots;
		let count = 0;

		// the renderables in a row, their poses in the store's dense arrays:
		// physics poses are interpolated by numeric history slot too
		for ( let i = 0; i < renderCount; i++ ) {
			const slot = slots[i]!;
			const a = slot * PoseStride;
			let source: Float64Array = poses;
			let s = a;

			if ( interpolated[slot] === 1 ) {
				histories.WriteInterpolated( historySlots[slot]!, at, pose, 0 );
				// A kinematic spinner: the mesh turns with the script, not
				// with the pose recorded for the physics step.
				if ( world.Poses.ScriptRotation[slot] === 1 ) {
					pose[3] = poses[a + 3]!;
					pose[4] = poses[a + 4]!;
					pose[5] = poses[a + 5]!;
					pose[6] = poses[a + 6]!;
				}
				source = pose;
				s = 0;
			}
			if ( sent[a] === source[s] && sent[a + 1] === source[s + 1]
				&& sent[a + 2] === source[s + 2]
				&& sent[a + 3] === source[s + 3]
				&& sent[a + 4] === source[s + 4]
				&& sent[a + 5] === source[s + 5]
				&& sent[a + 6] === source[s + 6] ) {
				continue;
			}
			const base = count * TRANSFORM_STRIDE;

			// named by its slot: the renderer finds it by index
			frame[base] = slot;
			for ( let k = 0; k < PoseStride; k++ ) {
				const value = source[s + k]!;
				sent[a + k] = value;
				frame[base + 1 + k] = value;
			}
			count++;
		}

		const camera = this._render.MainCamera?.GetPose( at ) ?? null;

		// Request camera-driven SDF meshing only while the game advances.
		if ( !paused ) {
			this._sdf.Tick(
				camera?.transform ?? NoCameraPose, camera?.basis ?? "legacy",
			);
		}
		// nothing moved: the camera alone, in a small buffer (the large one
		// stays for a frame that moves things)
		if ( count === 0 ) {
			this._framePool.Return( buffer );
			buffer = this._cameraPool.Take( CAMERA_STRIDE * 8 );
		}
		this._render.PostFrame(
			frameId,
			count,
			buffer,
			camera,
			this._sdf.TakeDynamic( sdfEpoch, sdfAt ),
			at,
			rawAt === null ? undefined : physicsEpoch,
			rawAt ?? undefined,
			false,
			"blender",
		);
	}

	/** PostFrame's scratch: one pose. */
	private readonly _pose = new Float64Array( 7 );

	/**
	 * A frame buffer back: the camera-only ones to their own pool (a large
	 * one never goes out for a camera alone, and a frame that moves things
	 * never waits for a large one to come back).
	 */
	public ReturnFrameBuffer( buffer: ArrayBuffer ): void {
		( buffer.byteLength < FrameBytes
			? this._cameraPool
			: this._framePool ).Return( buffer );
	}

	/** Buffers of the frames where nothing moved: the camera alone. */
	private readonly _cameraPool = new CSBufferPool(
		FramePoolSize,
		CameraFrameBytes,
	);

	/** Frame buffers the renderer gave back (a few, the larger ones). */
	private readonly _framePool = new CSBufferPool( FramePoolSize, FrameBytes );
}

/** @deprecated Use CSGameRenderFrames. */
export { CSGameRenderFrames as GameRenderFrames };
