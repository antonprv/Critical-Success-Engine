// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { WriteBlenderPose } from "../../Engine/Math/WorldBasis";
import { CSBufferPool } from "../Common/BufferPool";
import {
	PhysicsSnapshotBufferLimit,
	PhysicsRenderPoseStride,
	type FPhysicsToRenderMessage,
	type FRenderToPhysicsMessage,
} from "../Protocol/PhysicsRenderProtocol";
import { BODY_STRIDE } from "../Protocol/TransformProtocol";

/**
 * A bounded copy of render poses (or a legacy raw snapshot for diagnostics).
 * No credit: skip this render snapshot, never stall the simulation. Native
 * ports keep and reuse their source buffer; browser ports get it back.
 */
export class CSPhysicsSnapshotSender {
	private readonly _pool = new CSBufferPool(
		PhysicsSnapshotBufferLimit,
		1024,
	);

	private readonly _ids = new Float64Array( PhysicsSnapshotBufferLimit );

	private _nextId = 1;

	private _epoch = 0;

	public constructor(
		private readonly _port: MessagePort,
		private readonly _copied = false,
	) {
		_port.onmessage = ( event: MessageEvent<FRenderToPhysicsMessage> ) => {
			const message = event.data;

			if ( ( message.Type === "return" ) === this._copied ) {
				return;
			}

			for ( let i = 0; i < this._ids.length; i++ ) {
				if ( this._ids[i] === message.Id && message.Id > 0 ) {
					this._ids[i] = 0;
					if ( message.Type === "return" ) {
						this._pool.Return( message.Buffer );
					}
					return;
				}
			}
		};
	}

	public Reset( epoch = this._epoch + 1 ): void {
		this._epoch = epoch;
		this._port.postMessage( {
			Type: "reset", Epoch: this._epoch,
		} satisfies FPhysicsToRenderMessage );
	}

	public Fail(): void {
		this._port.postMessage(
			{ Type: "failed" } satisfies FPhysicsToRenderMessage,
		);
	}

	public Send(
		step: number,
		bodyCount: number,
		bodies: ArrayBuffer,
	): boolean {
		return this.SendBufferInternal( step, bodyCount, bodies, BODY_STRIDE );
	}

	public SendPoses(
		step: number, bodyCount: number, poses: ArrayBuffer,
		sourceBasis?: "blender" | "legacy",
	): boolean {
		return this.SendBufferInternal(
			step, bodyCount, poses, PhysicsRenderPoseStride, "render-poses", sourceBasis,
		);
	}

	private SendBufferInternal(
		step: number, bodyCount: number, bodies: ArrayBuffer, stride: number,
		format?: "render-poses",
		sourceBasis?: "blender" | "legacy",
	): boolean {
		for ( let i = 0; i < this._ids.length; i++ ) {
			if ( this._ids[i] !== 0 ) {
				continue;
			}
			const length = bodyCount * stride;
			const buffer = this._pool.Take( length * 8 );
			const id = this._nextId++;

			const target = new Float64Array( buffer );
			target.set( new Float64Array( bodies, 0, length ) );
			if ( sourceBasis === "legacy" ) {
				for ( let at = 3; at < length; at += stride ) {
					WriteBlenderPose( target, at, target, at );
				}
			}
			this._ids[i] = id;
			this._port.postMessage( {
				Type: "snapshot", Id: id, Epoch: this._epoch, Step: step,
				BodyCount: bodyCount, Buffer: buffer, Copied: this._copied,
				...( format ? { Format: format } : {} ),
				...( sourceBasis ? { Basis: "blender" as const } : {} ),
			} satisfies FPhysicsToRenderMessage, [buffer] );
			if ( this._copied ) {
				this._pool.Return( buffer );
			}
			return true;
		}
		return false;
	}
}

/** @deprecated Use CSPhysicsSnapshotSender. */
export { CSPhysicsSnapshotSender as PhysicsSnapshotSender };
