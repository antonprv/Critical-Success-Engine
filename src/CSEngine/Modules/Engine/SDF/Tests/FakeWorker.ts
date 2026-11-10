// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	MeshWorkerHost,
	type FromMeshWorker,
	type FromSdfMeshWorker,
	type FromVolumeWorker,
	type MeshWorkerPort,
	type ToMeshWorker,
} from "../Source/Index";

/** A worker in the same thread: messages are cloned, replies come later. */
export class FakeWorker implements MeshWorkerPort {
	public readonly Host = new MeshWorkerHost();

	public onmessage: ( ( event: { data: FromSdfMeshWorker; } ) => void )
		| null = null;

	public Terminated = false;

	/** Replies waiting for Flush (with Manual), else sent on a microtask. */
	public readonly Held: FromMeshWorker[] = [];

	public readonly Volumes: FromVolumeWorker[] = [];

	public constructor( public Manual = false ) {
	}

	public postMessage(
		message: ToMeshWorker,
		transfer: Transferable[] = [],
	): void {
		const reply = this.Host.Handle(
			structuredClone( message, { transfer } ),
		);

		if ( !reply ) {
			return;
		}

		const copy = structuredClone(
			reply.Message,
			{ transfer: reply.Transfer },
		);

		if ( this.Manual ) {
			if ( copy.Type === "volume" ) {
				this.Volumes.push( copy );
			} else {
				this.Held.push( copy );
			}
		} else {
			queueMicrotask( () => this.onmessage?.( { data: copy } ) );
		}
	}

	public Flush( index = 0 ): void {
		const [ message ] = this.Held.splice( index, 1 );

		this.onmessage?.( { data: message! } );
	}

	public FlushVolume(): void {
		this.onmessage?.( { data: this.Volumes.shift()! } );
	}

	public terminate(): void {
		this.Terminated = true;
	}
}
