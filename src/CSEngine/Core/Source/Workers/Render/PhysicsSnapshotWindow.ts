// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	PhysicsSnapshotLeaseLimit,
	PhysicsSnapshotWindowSize,
	type PhysicsRenderSnapshot,
	type PhysicsToRenderMessage,
	type RenderToPhysicsMessage,
} from "../Protocol/PhysicsRenderProtocol";

interface Entry {
	Snapshot: PhysicsRenderSnapshot | null;
	References: number;
	Current: boolean;
}

export interface PhysicsSnapshotLease {
	readonly Epoch: number;
	readonly FirstStep: number;
	readonly LastStep: number;
	readonly Count: number;
}

interface Lease extends PhysicsSnapshotLease {
	FrameId: number;
	Epoch: number;
	FirstStep: number;
	LastStep: number;
	Count: number;
	Indices: Int32Array;
}

const Capacity = PhysicsSnapshotWindowSize * ( PhysicsSnapshotLeaseLimit + 1 );

/**
 * A bounded owner of transferred snapshots. A frame pins an immutable window
 * until its reply arrives; new physics cannot evict those buffers. Resetting
 * the physics drops the current window, but keeps old frames' leases alive.
 * The next receiver stage must also check bindings and per-body coverage.
 */
export class PhysicsSnapshotWindow {
	private readonly _entries: Entry[] = Array.from(
		{ length: Capacity },
		() => ( { Snapshot: null, References: 0, Current: false } ),
	);

	private readonly _free = Int32Array.from(
		{ length: Capacity }, ( _, index ) => index,
	);

	private _freeCount = Capacity;

	private readonly _window = new Int32Array( PhysicsSnapshotWindowSize );

	private _count = 0;

	private readonly _leases: Lease[] = Array.from(
		{ length: PhysicsSnapshotLeaseLimit },
		() => ( {
			FrameId: 0, Epoch: 0, FirstStep: 0, LastStep: 0, Count: 0,
			Indices: new Int32Array( PhysicsSnapshotWindowSize ),
		} ),
	);

	private _epoch = 0;

	private _lastStep = -1;

	private _failed = false;

	private _received = 0;

	private _poseSnapshots = 0;

	private _poseBodies = 0;

	private _dropped = 0;

	private _bytes = 0;

	private _leased = 0;

	private _timedFrames = 0;

	private _coveredFrames = 0;

	public constructor( private readonly _port: MessagePort ) {
		_port.onmessage = ( event: MessageEvent<PhysicsToRenderMessage> ) => {
			this.Handle( event.data );
		};
	}

	/** Diagnostics only. Lease records themselves are reused. */
	public get Resources(): Record<string, number> {
		return {
			"PhysicsSnapshots.received": this._received,
			"PhysicsSnapshots.poseSnapshots": this._poseSnapshots,
			"PhysicsSnapshots.poseBodies": this._poseBodies,
			"PhysicsSnapshots.dropped": this._dropped,
			"PhysicsSnapshots.held": Capacity - this._freeCount,
			"PhysicsSnapshots.bytes": this._bytes,
			"PhysicsSnapshots.leases": this._leased,
			"PhysicsSnapshots.timedFrames": this._timedFrames,
			"PhysicsSnapshots.coveredFrames": this._coveredFrames,
		};
	}

	private Handle( message: PhysicsToRenderMessage ): void {
		if ( message.Type === "reset" ) {
			if ( message.Epoch > this._epoch ) {
				this.DropWindow();
				this._epoch = message.Epoch;
				this._lastStep = -1;
				this._failed = false;
			}
		} else if ( message.Type === "failed" ) {
			this._failed = true;
			this.DropWindow();
		} else {
			this.Receive( message );
		}
	}

	private Receive( snapshot: PhysicsRenderSnapshot ): void {
		if ( this._failed || snapshot.Epoch !== this._epoch
			|| snapshot.Step <= this._lastStep ) {
			this._dropped++;
			this.Return( snapshot );
			return;
		}
		if ( this._count > 0 && snapshot.Step !== this._lastStep + 1 ) {
			this.DropWindow();
		}
		if ( this._count === PhysicsSnapshotWindowSize ) {
			this.Retire( this._window[0]! );
			this._window.copyWithin( 0, 1 );
			this._count--;
		}
		// At most two four-entry leases plus the current window: a free
		// entry always exists after retiring the oldest current snapshot.
		const index = this._free[--this._freeCount]!;
		const entry = this._entries[index]!;

		entry.Snapshot = snapshot;
		entry.Current = true;
		this._window[this._count++] = index;
		this._lastStep = snapshot.Step;
		this._bytes += snapshot.Buffer.byteLength;
		this._received++;
		if ( snapshot.Format === "render-poses" ) {
			this._poseSnapshots++;
			this._poseBodies = snapshot.BodyCount;
		}
	}

	/** The returned metadata belongs to this frame only until Release/Clear. */
	public Retain( frameId: number ): PhysicsSnapshotLease | null {
		const previous = this.Find( frameId );

		if ( previous ) {
			return previous;
		}
		if ( frameId <= 0 || this._count < 2 ) {
			return null;
		}
		const lease = this.FreeLease();

		if ( !lease ) {
			return null;
		}
		lease.FrameId = frameId;
		lease.Epoch = this._epoch;
		lease.Count = this._count;
		lease.FirstStep = this._entries[this._window[0]!]!.Snapshot!.Step;
		lease.LastStep = this._lastStep;
		for ( let i = 0; i < this._count; i++ ) {
			const index = this._window[i]!;

			lease.Indices[i] = index;
			this._entries[index]!.References++;
		}
		this._leased++;
		return lease;
	}

	/** Read only through a live lease; the buffer must not be changed. */
	public Read(
		frameId: number, index: number,
	): Readonly<PhysicsRenderSnapshot> | null {
		const lease = this.Find( frameId );

		return lease && index >= 0 && index < lease.Count
			? this._entries[lease.Indices[index]!]!.Snapshot : null;
	}

	/** Time coverage only: does not authorize sampling any particular body. */
	public CheckTime(
		frameId: number,
		epoch: number,
		rawStep: number,
	): boolean {
		this._timedFrames++;
		const lease = this.Find( frameId );
		const covered = !!lease && lease.Epoch === epoch
			&& rawStep >= lease.FirstStep && rawStep <= lease.LastStep;

		if ( covered ) {
			this._coveredFrames++;
		}
		return covered;
	}

	public Release( frameId: number ): void {
		const lease = this.Find( frameId );

		if ( !lease ) {
			return;
		}
		for ( let i = 0; i < lease.Count; i++ ) {
			const index = lease.Indices[i]!;
			const entry = this._entries[index]!;

			entry.References--;
			if ( entry.References === 0 && !entry.Current ) {
				this.ReturnEntry( index );
			}
		}
		lease.FrameId = 0;
		lease.Count = 0;
		this._leased--;
	}

	/** A scene clear cancels frames as well as the current snapshot window. */
	public Clear(): void {
		this.DropWindow();
		for ( const lease of this._leases ) {
			this.Release( lease.FrameId );
		}
	}

	private Find( frameId: number ): Lease | undefined {
		if ( frameId > 0 ) {
			for ( let i = 0; i < this._leases.length; i++ ) {
				const lease = this._leases[i]!;

				if ( lease.FrameId === frameId ) {
					return lease;
				}
			}
		}
		return undefined;
	}

	private FreeLease(): Lease | undefined {
		for ( let i = 0; i < this._leases.length; i++ ) {
			const lease = this._leases[i]!;

			if ( lease.FrameId === 0 ) {
				return lease;
			}
		}
		return undefined;
	}

	private DropWindow(): void {
		for ( let i = 0; i < this._count; i++ ) {
			this.Retire( this._window[i]! );
		}
		this._count = 0;
	}

	private Retire( index: number ): void {
		const entry = this._entries[index]!;

		entry.Current = false;
		if ( entry.References === 0 ) {
			this.ReturnEntry( index );
		}
	}

	private ReturnEntry( index: number ): void {
		const entry = this._entries[index]!;
		const snapshot = entry.Snapshot!;

		this._bytes -= snapshot.Buffer.byteLength;
		entry.Snapshot = null;
		this._free[this._freeCount++] = index;
		this.Return( snapshot );
	}

	private Return( snapshot: PhysicsRenderSnapshot ): void {
		const reply: RenderToPhysicsMessage = snapshot.Copied
			? { Type: "release", Id: snapshot.Id }
			: { Type: "return", Id: snapshot.Id, Buffer: snapshot.Buffer };

		this._port.postMessage(
			reply, snapshot.Copied ? [] : [snapshot.Buffer],
		);
	}
}
