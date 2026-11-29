// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSSdfEditList } from "../Edits/EditList";
import { CSSdfBakedLayer } from "../Bake/SdfBakedLayer";
import type { FSdfEdit } from "../Edits/SdfEdit";
import { CSSdfDynamicEdits } from "../Edits/SdfDynamicEdits";
import { CSSdfField } from "../Field/SdfField";
import { CSSdfMeshChunks } from "../Mesh/MeshChunks";
import type { FSdfMeshData } from "../Mesh/SurfaceNets";
import { CSSdfWorld } from "../World/SdfWorld";
import { CSDenseSdfGrid, TexelBytes } from "../Bricks/DenseGrid";
import type { FSdfAabb } from "../Spatial/Aabb";
import type { FSdfVolumeData } from "../Engine/SdfVolumeData";

/** Main thread -> mesh worker. */
export type FToSdfMeshWorker =
	| {
		Type: "volume-init";
		Bounds: FSdfAabb;
		Texels: number;
		RangeSpacings: number;
		Data: Uint8Array;
		Slices?: Readonly<[ number, number ]>;
	}
	| { Type: "volume"; }
	| {
		Type: "init";
		/** The baked base (CSSdfBakedLayer.Serialize), or none. */
		Base: ArrayBuffer | null;
		/** The recent edits now (CSSdfEditList.Serialize), or none. */
		Edits: ArrayBuffer | null;
		/** The main world's version they are at. */
		Version: number;
		CellSize: number;
		ChunkCells: number;
		Ao: boolean;
		/** Skirts on the chunks' open borders (levels of detail). */
		Skirts?: boolean;
	}
	/** CSSdfEditList.TakeDelta of the main world. */
	| {
		Type: "delta";
		Delta: ArrayBuffer;
		/**
		 * Present for baked replicas: no repeated fold sampling (null:
		 * unchanged).
		 */
		Baked?: ArrayBufferLike | null;
	}
	| {
		Type: "mesh";
		Job: number;
		Key: string;
		Coord: [ number, number, number ];
		/** Its level of detail (none: 0). */
		Level?: number;
		/**
		 * For the physics alone: the dynamic edits it feels
		 * (CSSdfDynamicEdits.Packed), applied after the world's; no occlusion.
		 */
		Physics?: Float32Array;
	};

/** Mesh worker -> main thread. */
export interface FFromSdfMeshJob {
	Type: "meshed";
	Job: number;
	Key: string;
	Coord: [ number, number, number ];
	Level: number;
	/** The main world's version the mesh was made at. */
	Version: number;
	Mesh: FSdfMeshData;
	/** Made for the physics (with its dynamic edits). */
	Physics: boolean;
}

/** A reply and the buffers it hands over. */
export interface FSdfMeshWorkerReply {
	Message: FFromSdfMeshJob;
	Transfer: ArrayBuffer[];
}

export interface FFromSdfVolumeWorker {
	Type: "volume";
	Version: number;
	Volume: FSdfVolumeData | null;
}

export type FFromSdfMeshWorker = FFromSdfMeshJob | FFromSdfVolumeWorker;

export interface FSdfVolumeWorkerReply {
	Message: FFromSdfVolumeWorker;
	Transfer: ArrayBuffer[];
}

/**
 * What a mesh worker does (the worker file only wires it to its port): a
 * replica of the world - the same baked base, the main world's deltas
 * replayed in order, with baked fold results supplied by the pool - and
 * chunks meshed from it on request. Sparse bases replay the folds locally.
 * Messages on a port arrive in order, so a job always sees every edit sent
 * before it.
 */
export class CSSdfMeshWorkerHost {
	private _chunks: CSSdfMeshChunks | null = null;

	private _edits: CSSdfEditList | null = null;

	private _version = 0;

	private _base: CSSdfBakedLayer | null = null;

	private _volume: CSDenseSdfGrid | null = null;

	public Handle(
		message: Extract<FToSdfMeshWorker, { Type: "mesh"; }>,
	): FSdfMeshWorkerReply;
	public Handle(
		message: Extract<FToSdfMeshWorker, { Type: "volume"; }>,
	): FSdfVolumeWorkerReply;
	public Handle( message: FToSdfMeshWorker ):
		FSdfMeshWorkerReply | FSdfVolumeWorkerReply | null;
	public Handle( message: FToSdfMeshWorker ):
		FSdfMeshWorkerReply | FSdfVolumeWorkerReply | null {
		switch ( message.Type ) {
			case "volume-init":
				this._volume?.Dispose();
				this._volume = new CSDenseSdfGrid(
					this.ReadyInternal()[1].Field, message.Bounds, message.Texels,
					message.RangeSpacings, message.Data, message.Slices,
				);
				return null;
			case "volume": {
				const volume = this._volume;

				if ( !volume ) {
					throw new Error( "The mesh worker has no volume" );
				}
				if ( volume.Refresh() === 0 ) {
					return {
						Message: {
							Type: "volume", Version: this._version,
							Volume: null,
						},
						Transfer: [],
					};
				}

				const box = volume.WrittenBox;
				const x = box[0]!,
					y = box[1]!,
					z = box[2]!;
				const x1 = box[3]!,
					y1 = box[4]!,
					z1 = box[5]!;
				const width = x1 - x + 1;
				const height = y1 - y + 1;
				const depth = z1 - z + 1;
				const [ nx, ny, nz ] = volume.Resolution;
				const data = new Uint8Array(
					width * height * depth * TexelBytes,
				);
				let to = 0;

				for ( let k = z; k <= z1; k++ ) {
					for ( let j = y; j <= y1; j++ ) {
						const from = ( x + j * nx
							+ ( k - volume.Slices[0] ) * nx * ny ) * TexelBytes;

						data.set( volume.Data.subarray(
							from, from + width * TexelBytes,
						), to );
						to += width * TexelBytes;
					}
				}

				return {
					Message: {
						Type: "volume", Version: this._version,
						Volume: {
							Data: data, Resolution: volume.Resolution,
							Min: volume.Min, Spacing: volume.Spacing,
							Range: volume.Range,
							...width < nx || height < ny
								? {
									Region: [
										x,
										y,
										z,
										width,
										height,
										depth,
									] as const,
								}
								: z > 0 || z1 < nz - 1 ? { First: z } : {},
						},
					},
					Transfer: [ data.buffer ],
				};
			}
			case "init": {
				this._volume?.Dispose();
				this._volume = null;
				const field = message.Base
					? CSSdfWorld.FromBase(
						message.Base,
						{ MaxEdits: Infinity },
						message.Edits,
					).Field
					: new CSSdfField( message.Edits
						? CSSdfEditList.Deserialize( message.Edits )
						: new CSSdfEditList() );

				this._edits = field.Edits;
				this._base = field.Base instanceof CSSdfBakedLayer
					? field.Base
					: null;
				this._version = message.Version;
				this._chunks?.Dispose();
				this._chunks = new CSSdfMeshChunks( field, {
					CellSize: message.CellSize,
					ChunkCells: message.ChunkCells,
					Ao: message.Ao,
					Skirts: message.Skirts ?? false,
					Radius: 0,
				} );
				return null;
			}
			case "delta":
				this._version = this.ReadyInternal()[0].ApplyDelta(
					message.Delta, message.Baked === undefined,
				);
				if ( message.Baked ) {
					this._base!.ApplyChanges( message.Baked );
				}
				return null;
			case "mesh": {
				const physics = message.Physics;
				let extra: FSdfEdit[] = [];

				if ( physics ) {
					const dynamic = new CSSdfDynamicEdits();

					dynamic.Load( physics );
					extra = dynamic.AsEdits();
				}

				const level = message.Level ?? 0;
				const chunks = this.ReadyInternal()[1];
				const chunk = physics
					? chunks.Mesh(
						message.Key,
						message.Coord,
						extra,
						false,
						level,
					)
					: chunks.Mesh(
						message.Key,
						message.Coord,
						[],
						undefined,
						level,
					);
				const mesh = chunk.Mesh;

				return {
					Message: {
						Type: "meshed",
						Job: message.Job,
						Key: message.Key,
						Coord: message.Coord,
						Level: level,
						Version: this._version,
						Mesh: mesh,
						Physics: physics !== undefined,
					},
					Transfer: [
						mesh.Positions.buffer as ArrayBuffer,
						mesh.Normals.buffer as ArrayBuffer,
						mesh.Ao.buffer as ArrayBuffer,
						mesh.MaterialIds.buffer as ArrayBuffer,
						mesh.MaterialIdsB.buffer as ArrayBuffer,
						mesh.MaterialMix.buffer as ArrayBuffer,
						mesh.Indices.buffer as ArrayBuffer,
					],
				};
			}
		}
	}

	private ReadyInternal(): [ CSSdfEditList, CSSdfMeshChunks ] {
		if ( !this._edits || !this._chunks ) {
			throw new Error( "The mesh worker got work before init" );
		}
		return [ this._edits, this._chunks ];
	}
}

/** @deprecated Use CSSdfMeshWorkerHost. */
export { CSSdfMeshWorkerHost as MeshWorkerHost };

/** @deprecated Use FToSdfMeshWorker. */
export type ToMeshWorker = FToSdfMeshWorker;

/** @deprecated Use FFromSdfMeshJob. */
export type FromMeshWorker = FFromSdfMeshJob;

/** @deprecated Use FSdfMeshWorkerReply. */
export type MeshWorkerReply = FSdfMeshWorkerReply;

/** @deprecated Use FFromSdfVolumeWorker. */
export type FromVolumeWorker = FFromSdfVolumeWorker;

/** @deprecated Use FFromSdfMeshWorker. */
export type FromSdfMeshWorker = FFromSdfMeshWorker;

/** @deprecated Use FSdfVolumeWorkerReply. */
export type VolumeWorkerReply = FSdfVolumeWorkerReply;
