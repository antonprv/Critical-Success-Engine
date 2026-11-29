// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FSdfAppliedState, FSdfPhysicsChunk, FSdfToPhysics } from "@cse/sdf";
import { EPhysObjectKind, EPhysOpType } from "../Common/CommonEnums";
import type { FPhysicsCommand } from "../Protocol/PhysicsGameLogicProtocol";
import type { IPhysicsBridgeExports } from "./PhysicsBridgeContract";
import { CSPhysicsSdfQueue } from "./PhysicsSdfQueue";

/** Installs streamed SDF collision meshes and tracks their applied state. */
export class CSPhysicsSdfSurface {
	/** The SDF worker's scene, and its chunks' collision layer and mask. */
	private _sdfEpoch = 0;

	private _sdfState: FSdfAppliedState | null = null;

	private _sdfStateChanged = false;

	private _sdfLayer = 1;

	private _sdfMask = -1;

	/**
	 * SDF chunks by key: their static and its current shape (the physics
	 * itself pushes bodies out of a chunk that closed over them).
	 */
	private readonly _sdfChunks = new Map<string, FSdfChunkEntry>();

	/** Rebuilt chunks and the messages that are waiting on them. */
	private readonly _sdfQueue = new CSPhysicsSdfQueue();

	public constructor( private readonly _bridge: IPhysicsBridgeExports ) {
	}

	/** Forget the chunks discarded by a native world recreation. */
	public Reset(): void {
		this._sdfChunks.clear();
		this._sdfState = null;
		this._sdfStateChanged = true;
		this._sdfQueue.Drop();
	}

	/** Undefined means no change. Null invalidates the previous sample. */
	public TakeState(): FSdfAppliedState | null | undefined {
		if ( !this._sdfStateChanged ) {
			return undefined;
		}
		this._sdfStateChanged = false;
		return this._sdfState;
	}

	/**
	 * A message from the SDF worker: a new scene drops the old one's chunks;
	 * chunks of an older scene still on their way are ignored. New chunks and
	 * removed ones go in at once (nothing falls where the ground is coming);
	 * rebuilt ones wait for ApplySdf. A complete moving batch is applied in
	 * this task instead: no simulation step can observe a partial surface.
	 */
	public HandleSdf( message: FSdfToPhysics, zUp: boolean ): void {
		if ( message.Type === "begin" ) {
			this._sdfState = null;
			this._sdfStateChanged = true;
			this._sdfEpoch = message.Epoch;
			this._sdfLayer = message.Layer;
			this._sdfMask = message.Mask;
			this._sdfQueue.Drop();
			for ( const key of [ ...this._sdfChunks.keys() ] ) {
				this.RemoveSdfChunk( key );
			}
			return;
		}
		if ( message.Epoch !== this._sdfEpoch ) {
			this._sdfQueue.Ignore( message.Epoch );
			return;
		}

		const entry = this._sdfQueue.Open( message.Epoch );

		for ( const key of message.Removed ) {
			this._sdfQueue.Supersede( key );
			this.RemoveSdfChunk( key );
		}
		for ( const chunk of message.Built ) {
			this._sdfQueue.Supersede( chunk.Key );
			if ( !message.Atomic && this._sdfChunks.has( chunk.Key ) ) {
				this._sdfQueue.Enqueue( entry, chunk );
			} else {
				this.SetStreamedSdfChunkInternal( chunk, zUp );
			}
		}
		if ( message.Atomic ) {
			const state = message.DynamicState;

			this._sdfState = state ? {
				Epoch: message.Epoch, Version: state.Version,
				Ids: state.Ids.slice(), Data: state.Data.slice(),
			} : null;
			this._sdfStateChanged = true;
		}
		this._sdfQueue.Close( entry );
	}

	/**
	 * Swaps waiting rebuilt chunks in, oldest first, until `deadline`
	 * (performance.now()) - at least one, so they never stall.
	 */
	public ApplySdf( deadline: number, zUp: boolean ): void {
		this._sdfQueue.Apply( deadline, ( chunk ) => {
			this.SetStreamedSdfChunkInternal( chunk, zUp );
		} );
	}

	/** Rebuilt chunks waiting for ApplySdf. */
	public get SdfQueued(): number {
		return this._sdfQueue.Count;
	}

	/**
	 * The epochs of the "chunks" messages now all in, oldest first: the SDF
	 * worker is told each (it paces moving edits' chunks by them).
	 */
	public TakeSdfTaken(): number[] {
		return this._sdfQueue.Take();
	}

	private SetStreamedSdfChunkInternal( chunk: FSdfPhysicsChunk, zUp: boolean ): void {
		const rotation = Number( zUp ) - Number( chunk.Basis === "blender" );
		this.SetSdfChunk( {
			operation: EPhysOpType.SdfChunk,
			key: chunk.Key,
			positions: chunk.Positions,
			indices: chunk.Indices,
			layer: this._sdfLayer,
			mask: this._sdfMask,
			ownerId: 0,
		}, rotation );
	}

	/**
	 * Adds an SDF chunk, or swaps a rebuilt one in place (the static keeps
	 * its id, bodies resting on it wake up) and frees the old mesh.
	 */
	public SetSdfChunk(
		command: Extract<FPhysicsCommand, { operation: EPhysOpType.SdfChunk; }>,
		// Signed quarter turns about X from the geometry's basis to the solver.
		rotation = 0,
	): void {
		const { positions, indices } = command;

		if ( positions.length === 0 || indices.length === 0 ) {
			this.RemoveSdfChunk( command.key );
			return;
		}
		const chunk = this._sdfChunks.get( command.key );
		const sameGeometry = chunk !== undefined
			&& this.SameSdfGeometryInternal( chunk, positions, indices );
		const layer = command.layer | 0;
		const mask = command.mask | 0;
		const sameMetadata = chunk !== undefined && chunk.layer === layer
			&& chunk.mask === mask && chunk.ownerId === command.ownerId
			&& chunk.rotation === rotation;

		if ( sameGeometry && sameMetadata ) {
			return;
		}
		const shapeId = sameGeometry ? chunk.shapeId
			: this.BuildSdfShapeInternal( positions, indices );

		if ( shapeId === 0 ) {
			this.RemoveSdfChunk( command.key );
			return;
		}
		let staticId: number;

		if ( chunk && sameMetadata ) {
			staticId = chunk.staticId;
			this._bridge.SetStaticShape( staticId, shapeId );
		} else {
			if ( chunk ) {
				this._bridge.RemoveStatic( chunk.staticId );
			}
			staticId = this._bridge.AddStaticBody(
				shapeId, 0, 0, 0,
				rotation * Math.SQRT1_2, 0, 0, rotation ? Math.SQRT1_2 : 1,
				layer, mask, command.ownerId, EPhysObjectKind.Solid,
			);
		}
		if ( chunk && !sameGeometry ) {
			this._bridge.RemoveShape( chunk.shapeId );
		}
		this._sdfChunks.set( command.key, {
			staticId, shapeId, layer, mask, ownerId: command.ownerId, rotation,
			positionBits: sameGeometry ? chunk.positionBits : new Uint32Array(
				new Uint32Array( positions.buffer, positions.byteOffset,
					positions.length ),
			),
			indices: sameGeometry ? chunk.indices : indices.slice(),
		} );
		// Only an actual surface/filter change wakes bodies or pushes them out.
		this._bridge.SurfaceChanged( staticId );
	}

	/** Exact bits: copied snapshots cannot alias reused command buffers. */
	private SameSdfGeometryInternal(
		chunk: FSdfChunkEntry, positions: Float32Array, indices: Uint16Array,
	): boolean {
		if ( chunk.positionBits.length !== positions.length
			|| chunk.indices.length !== indices.length ) {
			return false;
		}
		const bits = new Uint32Array( positions.buffer, positions.byteOffset,
			positions.length );

		for ( let i = 0; i < bits.length; i++ ) {
			if ( bits[i] !== chunk.positionBits[i] ) {
				return false;
			}
		}
		for ( let i = 0; i < indices.length; i++ ) {
			if ( indices[i] !== chunk.indices[i] ) {
				return false;
			}
		}
		return true;
	}

	private BuildSdfShapeInternal(
		positions: Float32Array,
		indices: Uint16Array,
	): number {
		// the chunk's bytes into the bridge's own memory, then the mesh
		const view = this._bridge.ChunkBuffer(
			positions.byteLength + indices.byteLength,
		);

		try {
			view.set( new Uint8Array(
				positions.buffer,
				positions.byteOffset,
				positions.byteLength,
			) );
			view.set(
				new Uint8Array(
					indices.buffer,
					indices.byteOffset,
					indices.byteLength,
				),
				positions.byteLength,
			);
		} finally {
			view.dispose();
		}

		return this._bridge.AddIndexedMeshShape(
			positions.byteLength,
			indices.byteLength,
		);
	}

	public RemoveSdfChunk( key: string ): void {
		const chunk = this._sdfChunks.get( key );

		if ( chunk ) {
			this._bridge.RemoveStatic( chunk.staticId );
			this._bridge.RemoveShape( chunk.shapeId );
			this._sdfChunks.delete( key );
		}
	}

	//#endregion

}

/** An SDF chunk in the physics. */
interface FSdfChunkEntry {
	staticId: number;
	shapeId: number;
	layer: number;
	mask: number;
	ownerId: number;
	rotation: number;
	positionBits: Uint32Array;
	indices: Uint16Array;
}

/** @deprecated Use CSPhysicsSdfSurface. */
export { CSPhysicsSdfSurface as PhysicsSdfSurface };
