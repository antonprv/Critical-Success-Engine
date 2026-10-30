// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BufferPool } from "../Common/BufferPool";
import {
	PhysicsSnapshotBufferLimit,
	PhysicsRenderPoseStride,
	type PhysicsToRenderMessage,
	type RenderToPhysicsMessage,
} from "../Protocol/PhysicsRenderProtocol";
import { BODY_STRIDE } from "../Protocol/TransformProtocol";

/**
 * A bounded copy of render poses (or a legacy raw snapshot for diagnostics).
 * No credit: skip this render snapshot, never stall the simulation. Native
 * ports keep and reuse their source buffer; browser ports get it back.
 */
export class PhysicsSnapshotSender {
	private readonly _pool = new BufferPool( PhysicsSnapshotBufferLimit, 1024 );

	private readonly _ids = new Float64Array( PhysicsSnapshotBufferLimit );

	private _nextId = 1;

	private _epoch = 0;

	public constructor(
		private readonly _port: MessagePort,
		private readonly _copied = false,
	) {
		_port.onmessage = ( event: MessageEvent<RenderToPhysicsMessage> ) => {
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
		} satisfies PhysicsToRenderMessage );
	}

	public Fail(): void {
		this._port.postMessage(
			{ Type: "failed" } satisfies PhysicsToRenderMessage,
		);
	}

	public Send(
		step: number,
		bodyCount: number,
		bodies: ArrayBuffer,
	): boolean {
		return this.SendBuffer( step, bodyCount, bodies, BODY_STRIDE );
	}

	public SendPoses(
		step: number, bodyCount: number, poses: ArrayBuffer,
	): boolean {
		return this.SendBuffer(
			step, bodyCount, poses, PhysicsRenderPoseStride, "render-poses",
		);
	}

	private SendBuffer(
		step: number, bodyCount: number, bodies: ArrayBuffer, stride: number,
		format?: "render-poses",
	): boolean {
		for ( let i = 0; i < this._ids.length; i++ ) {
			if ( this._ids[i] !== 0 ) {
				continue;
			}
			const length = bodyCount * stride;
			const buffer = this._pool.Take( length * 8 );
			const id = this._nextId++;

			new Float64Array( buffer ).set(
				new Float64Array( bodies, 0, length ),
			);
			this._ids[i] = id;
			this._port.postMessage( {
				Type: "snapshot", Id: id, Epoch: this._epoch, Step: step,
				BodyCount: bodyCount, Buffer: buffer, Copied: this._copied,
				...( format ? { Format: format } : {} ),
			} satisfies PhysicsToRenderMessage, [buffer] );
			if ( this._copied ) {
				this._pool.Return( buffer );
			}
			return true;
		}
		return false;
	}
}
