// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CSPhysicsCommandWriter,
} from "../../Workers/Protocol/PhysicsCommandBuffer";
import type {
	FGameLogicToPhysicsMessage,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";

/** Owns command batches and the buffers exchanged with physics. */
export class CSPhysicsCommandTransport {
	public readonly Writer = new CSPhysicsCommandWriter();

	public constructor(
		private readonly _port: MessagePort,
		private readonly bIsRemote: boolean,
	) {
	}

	/**
	 * Sends everything queued since the last flush as one message, with the
	 * buffers read since (back to the physics for its next steps). The runtime
	 * calls this at the end of each tick/frame.
	 */
	public Flush( failed: boolean ): void {
		const writer = this.Writer;

		if ( failed ) {
			writer.Clear();
			this._returning.length = 0;
			this._returningAnswers.length = 0;
			return;
		}
		if ( writer.Empty && this._returning.length === 0
			&& this._returningAnswers.length === 0 ) {
			return;
		}
		const transfer: Transferable[] = [];
		const message: FGameLogicToPhysicsMessage = {
			commands: writer.Data,
			length: writer.Length,
			objects: writer.Objects,
			recycle: !this.bIsRemote,
		};

		if ( this._returning.length > 0 ) {
			message.buffers = this._returning.splice( 0 );
			transfer.push( ...message.buffers );
		}
		if ( this._returningAnswers.length > 0 ) {
			message.answers = this._returningAnswers.splice( 0 );
			transfer.push( ...message.answers );
		}
		if ( this.bIsRemote ) {
			// another process: a copy of what was written, the buffer stays
			message.commands = writer.Data.slice( 0, writer.Length );
			this._port.postMessage( message, transfer );
			writer.Clear();
		} else {
			transfer.push( writer.Data.buffer );
			this._port.postMessage( message, transfer );
			writer.Detach();
		}
	}

	/** Snapshot buffers read, going back with the next flush. */
	private readonly _returning: ArrayBuffer[] = [];

	/** Query answer buffers read, going back with the next flush. */
	private readonly _returningAnswers: ArrayBuffer[] = [];

	public ReturnCommands( buffers?: ArrayBuffer[] | null ): void {
		if ( buffers ) {
			this.Writer.Pool.ReturnAll( buffers );
		}
	}

	public ReturnAnswer( buffer: ArrayBuffer ): void {
		if ( !this.bIsRemote ) {
			this._returningAnswers.push( buffer );
		}
	}

	public ReturnSnapshot(
		bodies: ArrayBuffer, characters: ArrayBuffer,
	): void {
		if ( !this.bIsRemote ) {
			this._returning.push( bodies, characters );
		}
	}
}

/** @deprecated Use CSPhysicsCommandTransport. */
export { CSPhysicsCommandTransport as PhysicsCommandTransport };
