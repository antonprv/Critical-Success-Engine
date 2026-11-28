// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	PhysicsSnapshotLeaseLimit,
	PhysicsSnapshotWindowSize,
	type FPhysicsRenderSnapshot,
	type FPhysicsToRenderMessage,
	type FRenderToPhysicsMessage,
} from "../Protocol/PhysicsRenderProtocol";
import { CSPhysicsPoseIndex } from "./PhysicsPoseIndex";
import { CSPhysicsPoseFrame } from "./PhysicsPoseFrame";

interface FSnapshotWindowEntry {
	Snapshot: FPhysicsRenderSnapshot | null;
	Poses: CSPhysicsPoseIndex;
	References: number;
	Current: boolean;
}

export interface IPhysicsSnapshotLease {
	readonly Epoch: number;
	readonly FirstStep: number;
	readonly LastStep: number;
	readonly Count: number;
}

interface ITrackedPhysicsSnapshotLease extends IPhysicsSnapshotLease {
	Poses: CSPhysicsPoseFrame;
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
 * The caller must authorize mesh bindings and the first logical pose before
 * using WritePose; time coverage alone never authorizes a body.
 */
export class CSPhysicsSnapshotWindow {
	private readonly _entries: FSnapshotWindowEntry[] = Array.from(
		{ length: Capacity },
		() => ( {
			Snapshot: null, Poses: new CSPhysicsPoseIndex(),
			References: 0, Current: false,
		} ),
	);

	private readonly _free = Int32Array.from(
		{ length: Capacity }, ( _, index ) => index,
	);

	private _freeCount = Capacity;

	private readonly _window = new Int32Array( PhysicsSnapshotWindowSize );

	private _count = 0;

	private readonly _leases: ITrackedPhysicsSnapshotLease[] = Array.from(
		{ length: PhysicsSnapshotLeaseLimit },
		() => ( {
			Poses: new CSPhysicsPoseFrame(),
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
		_port.onmessage = ( event: MessageEvent<FPhysicsToRenderMessage> ) => {
			this.HandleInternal( event.data );
		};
	}

	/** Diagnostics only. Lease records themselves are reused. */
	public get Resources(): Record<string, number> {
		let indexBytes = 0;

		for ( let i = 0; i < this._entries.length; i++ ) {
			indexBytes += this._entries[i]!.Poses.Bytes;
		}
		for ( let i = 0; i < this._leases.length; i++ ) {
			indexBytes += this._leases[i]!.Poses.Bytes;
		}
		return {
			"PhysicsSnapshots.received": this._received,
			"PhysicsSnapshots.poseSnapshots": this._poseSnapshots,
			"PhysicsSnapshots.poseBodies": this._poseBodies,
			"PhysicsSnapshots.dropped": this._dropped,
			"PhysicsSnapshots.held": Capacity - this._freeCount,
			"PhysicsSnapshots.bytes": this._bytes,
			"PhysicsSnapshots.indexBytes": indexBytes,
			"PhysicsSnapshots.leases": this._leased,
			"PhysicsSnapshots.timedFrames": this._timedFrames,
			"PhysicsSnapshots.coveredFrames": this._coveredFrames,
		};
	}

	private HandleInternal( message: FPhysicsToRenderMessage ): void {
		if ( message.Type === "reset" ) {
			if ( message.Epoch > this._epoch ) {
				this.InvalidatePosesInternal();
				this.DropWindowInternal();
				this._epoch = message.Epoch;
				this._lastStep = -1;
				this._failed = false;
			}
		} else if ( message.Type === "failed" ) {
			this.InvalidatePosesInternal();
			this._failed = true;
			this.DropWindowInternal();
		} else {
			this.ReceiveInternal( message );
		}
	}

	private ReceiveInternal( snapshot: FPhysicsRenderSnapshot ): void {
		if ( this._failed || snapshot.Epoch !== this._epoch
			|| snapshot.Step <= this._lastStep ) {
			this._dropped++;
			this.ReturnInternal( snapshot );
			return;
		}
		if ( this._count > 0 && snapshot.Step !== this._lastStep + 1 ) {
			this.DropWindowInternal();
		}
		if ( this._count === PhysicsSnapshotWindowSize ) {
			this.RetireInternal( this._window[0]! );
			this._window.copyWithin( 0, 1 );
			this._count--;
		}
		// At most two four-entry leases plus the current window: a free
		// entry always exists after retiring the oldest current snapshot.
		const index = this._free[--this._freeCount]!;
		const entry = this._entries[index]!;

		entry.Snapshot = snapshot;
		entry.Poses.Update( snapshot );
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
	public Retain( frameId: number ): IPhysicsSnapshotLease | null {
		const previous = this.FindInternal( frameId );

		if ( previous ) {
			return previous;
		}
		if ( frameId <= 0 || this._count < 2 ) {
			return null;
		}
		const lease = this.FreeLeaseInternal();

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
	): Readonly<FPhysicsRenderSnapshot> | null {
		const lease = this.FindInternal( frameId );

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
		const lease = this.FindInternal( frameId );
		const covered = !!lease && lease.Epoch === epoch
			&& rawStep >= lease.FirstStep && rawStep <= lease.LastStep;

		if ( covered ) {
			this._coveredFrames++;
		}
		return covered;
	}

	/**
	 * Read a complete pose through this frame's pinned window. No clamping,
	 * extrapolation or sparse legacy poses. Both steps must follow the
	 * binding's first accepted raw step. The caller must still authorize the
	 * ready mesh, enabled binding and first logical step (CanUsePhysicsPose).
	 */
	public WritePose(
		frameId: number, epoch: number, rawStep: number,
		slot: number, id: number, version: number, firstRawStep: number,
		out: Float64Array, offset: number,
	): boolean {
		return this.PreparePoses( frameId, epoch, 0, rawStep )?.WritePose(
			slot, id, version, firstRawStep, out, offset,
		) ?? false;
	}

	/**
	 * Select the immutable endpoints once for this frame, not once per body.
	 */
	public PreparePoses(
		frameId: number, epoch: number, logicalStep: number, rawStep: number,
		outputBlender = false,
	): CSPhysicsPoseFrame | null {
		const lease = this.FindInternal( frameId );

		if ( this._failed || epoch !== this._epoch || !lease
			|| lease.Epoch !== epoch
			|| !( rawStep >= lease.FirstStep && rawStep <= lease.LastStep ) ) {
			return null;
		}
		// A lease contains consecutive integer steps. An exact boundary needs
		// only that snapshot; a fractional time needs its two neighbours.
		const first = Math.floor( rawStep - lease.FirstStep );
		const last = Math.ceil( rawStep - lease.FirstStep );
		const a = this._entries[lease.Indices[first]!]!;
		const b = this._entries[lease.Indices[last]!]!;
		const basis = a.Snapshot!.Basis;

		if ( basis !== b.Snapshot!.Basis ) {
			return null;
		}

		lease.Poses.Set(
			a.Poses, b.Poses, epoch, logicalStep, rawStep,
			a.Snapshot!.Step, b.Snapshot!.Step, basis, outputBlender,
		);
		return lease.Poses;
	}

	public Release( frameId: number ): void {
		const lease = this.FindInternal( frameId );

		if ( !lease ) {
			return;
		}
		lease.Poses.Clear();
		for ( let i = 0; i < lease.Count; i++ ) {
			const index = lease.Indices[i]!;
			const entry = this._entries[index]!;

			entry.References--;
			if ( entry.References === 0 && !entry.Current ) {
				this.ReturnEntryInternal( index );
			}
		}
		lease.FrameId = 0;
		lease.Count = 0;
		this._leased--;
	}

	private InvalidatePosesInternal(): void {
		for ( let i = 0; i < this._leases.length; i++ ) {
			this._leases[i]!.Poses.Clear();
		}
	}

	/** A scene clear cancels frames as well as the current snapshot window. */
	public Clear(): void {
		this.DropWindowInternal();
		for ( const lease of this._leases ) {
			this.Release( lease.FrameId );
		}
	}

	private FindInternal( frameId: number ): ITrackedPhysicsSnapshotLease | undefined {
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

	private FreeLeaseInternal(): ITrackedPhysicsSnapshotLease | undefined {
		for ( let i = 0; i < this._leases.length; i++ ) {
			const lease = this._leases[i]!;

			if ( lease.FrameId === 0 ) {
				return lease;
			}
		}
		return undefined;
	}

	private DropWindowInternal(): void {
		for ( let i = 0; i < this._count; i++ ) {
			this.RetireInternal( this._window[i]! );
		}
		this._count = 0;
	}

	private RetireInternal( index: number ): void {
		const entry = this._entries[index]!;

		entry.Current = false;
		if ( entry.References === 0 ) {
			this.ReturnEntryInternal( index );
		}
	}

	private ReturnEntryInternal( index: number ): void {
		const entry = this._entries[index]!;
		const snapshot = entry.Snapshot!;

		this._bytes -= snapshot.Buffer.byteLength;
		entry.Snapshot = null;
		entry.Poses.Clear();
		this._free[this._freeCount++] = index;
		this.ReturnInternal( snapshot );
	}

	private ReturnInternal( snapshot: FPhysicsRenderSnapshot ): void {
		const reply: FRenderToPhysicsMessage = snapshot.Copied
			? { Type: "release", Id: snapshot.Id }
			: { Type: "return", Id: snapshot.Id, Buffer: snapshot.Buffer };

		this._port.postMessage(
			reply, snapshot.Copied ? [] : [snapshot.Buffer],
		);
	}
}

/** @deprecated Use IPhysicsSnapshotLease. */
export type { IPhysicsSnapshotLease as PhysicsSnapshotLease };

/** @deprecated Use CSPhysicsSnapshotWindow. */
export { CSPhysicsSnapshotWindow as PhysicsSnapshotWindow };
