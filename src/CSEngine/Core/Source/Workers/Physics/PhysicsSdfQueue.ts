// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FSdfPhysicsChunk } from "@cse/sdf";

/** One SDF "chunks" message and how many of its rebuilds still wait. */
export interface FSdfQueueMessage {
	readonly epoch: number;
	waiting: number;
}

/**
 * Rebuilt SDF chunks waiting for the physics' spare time, and which
 * messages are fully installed. PhysicsWorld chooses what waits and
 * installs the mesh.
 */
export class CSPhysicsSdfQueue {
	/**
	 * By key. A newer build replaces one that still waits, and the old mesh
	 * stays until Apply. Installing every rebuild at once left no time to
	 * step.
	 */
	private readonly _queued = new Map<string, FQueuedSdfChunk>();

	/** In arrival order. Taken once none of its chunks still waits. */
	private readonly _messages: FSdfQueueMessage[] = [];

	private readonly _taken: number[] = [];

	public get Count(): number {
		return this._queued.size;
	}

	/** Epochs of messages now fully in, oldest first. */
	public Take(): number[] {
		return this._taken.splice( 0 );
	}

	/**
	 * An older scene still in flight: its epoch is taken and nothing is
	 * installed.
	 */
	public Ignore( epoch: number ): void {
		this._taken.push( epoch );
	}

	/** A new scene or world. What waits belongs to the old one and is taken. */
	public Drop(): void {
		this._queued.clear();
		for ( const message of this._messages.splice( 0 ) ) {
			this._taken.push( message.epoch );
		}
	}

	public Open( epoch: number ): FSdfQueueMessage {
		return { epoch, waiting: 0 };
	}

	/** A newer build or a removal replaces a chunk that is still waiting. */
	public Supersede( key: string ): void {
		const queued = this._queued.get( key );

		if ( queued ) {
			queued.message.waiting--;
			this._queued.delete( key );
		}
	}

	public Enqueue(
		message: FSdfQueueMessage,
		chunk: FSdfPhysicsChunk,
	): void {
		this._queued.set( chunk.Key, { chunk, message } );
		message.waiting++;
	}

	/**
	 * The message is closed. Leading messages with nothing waiting are taken.
	 */
	public Close( message: FSdfQueueMessage ): void {
		this._messages.push( message );
		this.ReleaseInternal();
	}

	/**
	 * Install waiting chunks, oldest first, until `deadline`
	 * (performance.now()). At least one is installed so they never stall.
	 */
	public Apply(
		deadline: number,
		install: ( chunk: FSdfPhysicsChunk ) => void,
	): void {
		for ( const [key, queued] of this._queued ) {
			this._queued.delete( key );
			queued.message.waiting--;
			install( queued.chunk );
			if ( performance.now() >= deadline ) {
				break;
			}
		}
		this.ReleaseInternal();
	}

	private ReleaseInternal(): void {
		while ( this._messages.length > 0
			&& this._messages[0]!.waiting === 0 ) {
			this._taken.push( this._messages.shift()!.epoch );
		}
	}
}

interface FQueuedSdfChunk {
	chunk: FSdfPhysicsChunk;
	message: FSdfQueueMessage;
}

/** @deprecated Use FSdfQueueMessage. */
export type { FSdfQueueMessage as SdfQueueMessage };

/** @deprecated Use CSPhysicsSdfQueue. */
export { CSPhysicsSdfQueue as PhysicsSdfQueue };
