// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { CSSdfBakedLayer, type ISdfBakedChanges } from "../Bake/SdfBakedLayer";
import type { FSdfAabb } from "../Spatial/Aabb";
import {
	type FSdfChunkJob,
	CSSdfMeshChunks,
	type FSdfMeshChunksOptions,
	type FSdfMeshChunksUpdate,
	type FSdfChunk,
	type ISdfChunkSource,
} from "../Mesh/MeshChunks";
import type { CSSdfWorld } from "../World/SdfWorld";
import type {
	FFromSdfMeshWorker, FToSdfMeshWorker,
} from "./MeshWorkerHost";
import { type CSDenseSdfGrid, TexelBytes } from "../Bricks/DenseGrid";
import type { FSdfVolumeData } from "../Engine/SdfVolumeData";

/** What the pool needs of a worker (a Worker, or a stand-in in tests). */
export interface ISdfMeshWorkerPort {
	postMessage( message: FToSdfMeshWorker, transfer?: Transferable[] ): void;
	onmessage: ( ( event: { data: FFromSdfMeshWorker; } ) => void ) | null;
	terminate(): void;
}

export interface FSdfMeshWorkersOptions extends FSdfMeshChunksOptions {
	/** Workers in the pool. Default: up to four, leaving one logical core. */
	Workers?: number;
	/** Chunks a worker is given at once. Default 2. */
	InFlight?: number;
}

interface FSdfWorkerSlot {
	Port: ISdfMeshWorkerPort;
	Busy: number;
}

/** Workers that mesh chunks for the physics' moving edits. */
const PhysicsSlots = 2;

interface FSdfVolumeUpdate {
	Version: number;
	Volumes: FSdfVolumeData[];
}

/**
 * The mesh tier meshed in parallel (sdf-design.md 9.6, 22.3): the same area and
 * priorities as CSSdfMeshChunks, but every chunk is meshed by one of several
 * workers, each holding a replica of the world. Each Update sends the
 * world's new edits to all of them, hands queued chunks to the least busy
 * ones, and returns the meshes that came back since. A chunk an edit
 * changes while it is being meshed is meshed again once that mesh is back.
 *
 * The pool owns the world's delta stream (CSSdfEditList.TakeDelta).
 */
export class CSSdfMeshWorkers implements ISdfChunkSource {
	/** A reply has freed capacity or made completed work available. */
	public OnReady: ( () => void ) | null = null;

	private readonly _chunks: CSSdfMeshChunks;

	private readonly _workers: FSdfWorkerSlot[] = [];

	private readonly _inFlight: number;

	private _nextJob = 1;

	/** Per chunk being meshed: its job. */
	private readonly _latest = new Map<string, number>();

	private _ready: FSdfChunk[] = [];

	/** Physics meshes being made, and the ones back. */
	private _physicsBusy = 0;

	private _physicsReady: FSdfChunk[] = [];

	private readonly _baked: ISdfBakedChanges | null;

	private _volumeRequested = -1;

	private _volumeBusy = 0;

	private _volumeReady: FSdfVolumeUpdate | null = null;

	private _volumeSlices: FSdfVolumeData[] = [];

	private _volumeWorkers: FSdfWorkerSlot[] = [];

	public constructor(
		private readonly _world: CSSdfWorld,
		options: FSdfMeshWorkersOptions,
		spawn: () => ISdfMeshWorkerPort,
	) {
		this._chunks = new CSSdfMeshChunks( _world.Field, options );
		this._inFlight = options.InFlight ?? 2;

		const count = options.Workers ?? FMath.Max(
			1,
			FMath.Min(
				4,
				( globalThis.navigator?.hardwareConcurrency ?? 2 ) - 1,
			),
		);
		// the workers start from the world as it is now; the deltas
		// collected so far are in it already
		_world.Edits.TakeDelta();

		const base = _world.Base.Serialize();
		const edits = _world.Edits.Serialize();

		this._baked = _world.Base instanceof CSSdfBakedLayer
			? _world.Base.WatchChanges() : null;

		for ( let i = 0; i < count; i++ ) {
			const slot: FSdfWorkerSlot = { Port: spawn(), Busy: 0 };
			const own = base.slice( 0 );
			const recent = edits.slice( 0 );

			slot.Port.onmessage = ( event ) => this.ReceiveInternal( slot, event.data );
			slot.Port.postMessage( {
				Type: "init",
				Base: own,
				Edits: recent,
				Version: _world.Edits.Version,
				CellSize: this._chunks.CellSize,
				ChunkCells: this._chunks.ChunkCells,
				Ao: options.Ao ?? true,
				Skirts: options.Skirts ?? this._chunks.Levels > 1,
			}, [ own, recent ] );
			this._workers.push( slot );
		}
	}

	/** Workers in the pool. */
	public get Workers(): number {
		return this._workers.length;
	}

	/** Chunks queued or being meshed. */
	public get Pending(): number {
		return this._chunks.Pending + this._latest.size
			+ this._volumeBusy
			+ ( this._volumeRequested >= 0
				&& this._volumeRequested < this._world.Edits.Version ? 1 : 0 );
	}

	/** Seed disjoint partitions without repeating the initial volume sample. */
	public SetVolume( bounds: FSdfAabb, texels: number, grid: CSDenseSdfGrid ): void {
		const [ nx, ny, nz ] = grid.Resolution;
		const count = Math.min( 4, this._workers.length, nz );
		const slice = nx * ny * TexelBytes;

		this._volumeWorkers = this._workers.slice( 0, count );
		for ( let i = 0; i < count; i++ ) {
			const first = Math.floor( nz * i / count );
			const last = Math.floor( nz * ( i + 1 ) / count ) - 1;
			const data = grid.Data.slice( first * slice, ( last + 1 ) * slice );

			this._volumeWorkers[i]!.Port.postMessage( {
				Type: "volume-init", Bounds: bounds, Texels: texels,
				RangeSpacings: grid.RangeSpacings, Data: data,
				Slices: [ first, last ],
			}, [ data.buffer ] );
		}
		this._volumeRequested = this._world.Edits.Version;
	}

	public TakeVolume(): FSdfVolumeUpdate | null {
		const ready = this._volumeReady;

		this._volumeReady = null;
		return ready;
	}

	/** The chunks a box reaches (see CSSdfMeshChunks.ChunksIn). */
	public ChunksIn( box: FSdfAabb ): FSdfChunkJob[] {
		return this._chunks.ChunksIn( box );
	}

	/** Active and retained LOD chunks whose geometry or AO an edit affects. */
	public AffectedKeys( box: FSdfAabb ): string[] {
		return this._chunks.AffectedKeys( box );
	}

	/** Whether every physics mesh asked for is back. */
	public get PhysicsIdle(): boolean {
		return this._physicsBusy === 0;
	}

	/**
	 * Meshes chunks for the physics alone, with dynamic edits (packed) after
	 * the world's: TakePhysics gives them as they come back.
	 */
	public MeshPhysics(
		jobs: readonly FSdfChunkJob[],
		dynamic: Float32Array,
	): void {
		// a couple of workers at most: the rest keep the cores free for the
		// render and the physics (the physics' chunks may come a frame later)
		const slots = this._workers.slice( 0, PhysicsSlots );

		for ( const job of jobs ) {
			const slot = slots.reduce(
				( best, next ) => ( next.Busy < best.Busy ? next : best ),
			);
			const own = dynamic.slice();

			slot.Busy++;
			this._physicsBusy++;
			slot.Port.postMessage( {
				Type: "mesh",
				Job: this._nextJob++,
				Key: job.Key,
				Coord: [ job.Coord[0], job.Coord[1], job.Coord[2] ],
				Level: job.Level,
				Physics: own,
			}, [ own.buffer ] );
		}
	}

	/** The physics meshes back since the last call. */
	public TakePhysics(): FSdfChunk[] {
		const ready = this._physicsReady;

		this._physicsReady = [];
		return ready;
	}

	public CenterOn( x: number, y: number, z: number ): void {
		this._chunks.CenterOn( x, y, z );
	}

	public Update(): FSdfMeshChunksUpdate {
		// Keep the mesh replicas on the in-flight volume's snapshot. Advancing
		// them on every tick would replace waiting meshes with newer versions
		// before the volume catches up, starving publication under steady
		// edits.
		if ( this._volumeBusy || this._volumeReady ) {
			const built = this._ready;

			this._ready = [];
			return { Built: built, Removed: [], Remaining: this.Pending };
		}
		const delta = this._world.Edits.TakeDelta();

		if ( new Uint32Array( delta, 0, 1 )[0]! > 0 ) {
			const baked = this._baked?.Take();
			// One immutable snapshot for all isolated workers. Later folds
			// write the base, never this packet; port order supplies the
			// version.
			const shared = baked && typeof SharedArrayBuffer !== "undefined"
				&& globalThis.crossOriginIsolated
				? new SharedArrayBuffer( baked.byteLength ) : null;

			if ( shared ) {
				new Uint8Array( shared ).set( new Uint8Array( baked! ) );
			}

			for ( const slot of this._workers ) {
				const own = delta.slice( 0 );
				const patch = shared ?? baked?.slice( 0 );

				slot.Port.postMessage( {
					Type: "delta", Delta: own,
					...this._baked ? { Baked: patch ?? null } : {},
				}, patch instanceof ArrayBuffer ? [ own, patch ] : [ own ] );
			}
		}
		// A single outstanding refresh shares the ordinary pool capacity.
		// Deltas ahead of it on the same port define its exact field version.
		if ( this._volumeRequested >= 0 && !this._volumeBusy
			&& !this._volumeReady
			&& this._volumeRequested < this._world.Edits.Version
			&& this._volumeWorkers.every(
				( slot ) => slot.Busy < this._inFlight,
			) ) {
			this._volumeRequested = this._world.Edits.Version;
			this._volumeBusy = this._volumeWorkers.length;
			for ( const slot of this._volumeWorkers ) {
				slot.Busy++;
				slot.Port.postMessage( { Type: "volume" } );
			}
		}
		this._chunks.Collect();

		const removed = this._chunks.TakeRemoved();

		for ( const key of removed ) {
			this._latest.delete( key );
		}

		const free = this._workers.reduce(
			( sum, slot ) => sum + Math.max( 0, this._inFlight - slot.Busy ),
			0,
		);

		// a chunk still being meshed waits for that mesh before the next one:
		// an edit moving every frame would otherwise keep the workers busy
		// with meshes that are dropped before they arrive
		const jobs = free > 0
			? this._chunks.Next( free, ( key ) => this._latest.has( key ) )
			: [];

		for ( const job of jobs ) {
			const slot = this._workers.reduce(
				( best, next ) => ( next.Busy < best.Busy ? next : best ),
			);
			const id = this._nextJob++;

			this._latest.set( job.Key, id );
			slot.Busy++;
			slot.Port.postMessage( {
				Type: "mesh",
				Job: id,
				Key: job.Key,
				Coord: [ job.Coord[0], job.Coord[1], job.Coord[2] ],
				Level: job.Level,
			} );
		}

		const built = this._ready;

		this._ready = [];
		return {
			Built: built,
			Removed: removed,
			Remaining: this.Pending,
		};
	}

	public Dispose(): void {
		this.OnReady = null;
		this._baked?.Stop();
		for ( const slot of this._workers ) {
			slot.Port.onmessage = null;
			slot.Port.terminate();
		}
		this._workers.length = 0;
		this._chunks.Dispose();
	}

	private ReceiveInternal( slot: FSdfWorkerSlot, message: FFromSdfMeshWorker ): void {
		this.TakeReplyInternal( slot, message );
		this.OnReady?.();
	}

	private TakeReplyInternal( slot: FSdfWorkerSlot, message: FFromSdfMeshWorker ): void {
		slot.Busy--;
		if ( message.Type === "volume" ) {
			if ( message.Volume ) {
				this._volumeSlices.push( message.Volume );
			}
			if ( --this._volumeBusy === 0 ) {
				this._volumeReady = {
					Version: message.Version, Volumes: this._volumeSlices,
				};
				this._volumeSlices = [];
			}
			return;
		}
		if ( message.Physics ) {
			this._physicsBusy--;
			this._physicsReady.push( {
				Key: message.Key,
				Coord: message.Coord,
				Level: message.Level,
				Mesh: message.Mesh,
				Version: message.Version,
			} );
			return;
		}
		// an older job's mesh (the chunk was asked for again) or a chunk that
		// left the area meanwhile: dropped
		if ( this._latest.get( message.Key ) !== message.Job ) {
			return;
		}
		this._latest.delete( message.Key );
		this._chunks.Built( message.Key );
		this._ready.push( {
			Key: message.Key,
			Coord: message.Coord,
			Level: message.Level,
			Mesh: message.Mesh,
			Version: message.Version,
		} );
	}
}

/** @deprecated Use CSSdfMeshWorkers. */
export { CSSdfMeshWorkers as SdfMeshWorkers };

/** @deprecated Use ISdfMeshWorkerPort. */
export type MeshWorkerPort = ISdfMeshWorkerPort;

/** @deprecated Use FSdfMeshWorkersOptions. */
export type MeshWorkersOptions = FSdfMeshWorkersOptions;
