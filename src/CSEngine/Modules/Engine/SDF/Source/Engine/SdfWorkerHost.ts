// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSSdfBakedLayer } from "../Bake/SdfBakedLayer";
import { ReorientVolume } from "./SdfVolumeData";
import { CSSdfSparseLayer } from "../Bake/SdfSparseLayer";
import { CSDenseSdfGrid } from "../Bricks/DenseGrid";
import { CSSdfDynamicEdits } from "../Edits/SdfDynamicEdits";
import { CSSdfEditList } from "../Edits/EditList";
import { CSSdfGroundPlane } from "../Field/BaseLayers";
import { CSSdfField } from "../Field/SdfField";
import { FindStandingPlace } from "../Field/Standing";
import type { FSdfChunkJob, FSdfMeshChunksUpdate, FSdfChunk } from "../Mesh/MeshChunks";
import { CreateAabb } from "../Spatial/Aabb";
import {
	CSSdfMeshWorkers,
	type ISdfMeshWorkerPort,
} from "../Workers/SdfMeshWorkers";
import { CSSdfWorld, type ISdfFoldBase } from "../World/SdfWorld";
import type {
	FFromSdfWorker,
	FPhysicsToSdf,
	FRenderToSdf,
	FSdfQuery,
	FSdfQueryResult,
	FSdfRenderChunk,
	FSdfSceneDescriptor,
	FSdfPhysicsChunk,
	FSdfDynamicState,
	FSdfToPhysics,
	FSdfToRender,
	FToSdfWorker,
} from "./SdfProtocol";

/** Where the SDF worker's messages go. */
export interface ISdfHostPorts {
	ToGameLogic( message: FFromSdfWorker ): void;
	ToRender( message: FSdfToRender, transfer: Transferable[] ): void;
	ToPhysics( message: FSdfToPhysics, transfer: Transferable[] ): void;
}

export interface FSdfHostOptions {
	/** Makes a mesh worker (CreateMeshWorker in the browser). */
	Spawn: () => ISdfMeshWorkerPort;
	/** Reads a baked base file. */
	Fetch: ( url: string ) => Promise<ArrayBuffer>;
	/** Mesh workers in the pool; default: CSSdfMeshWorkers' own. */
	Workers?: number;
	/**
	 * The area, the pool and the physics' chunks are seen to at most once in
	 * this many ms (default 4); the ticks between only bring their edits.
	 * GameLogic ticks every frame, uncapped thousands a second: work on
	 * every one would queue ticks faster than they are taken.
	 */
	PoolMs?: number;
}

interface FSdfLoadedState {
	Epoch: number;
	World: CSSdfWorld;
	Pool: CSSdfMeshWorkers;
	/** Whether GameLogic was told the area is meshed. */
	Meshed: boolean;
	/** The world sampled for the renderer (null: the scene wants none). */
	Volume: CSDenseSdfGrid | null;
	/** Field revision already sent to the renderer's sampled volume. */
	VolumeVersion: number;
	/** The dynamic edits the physics feels (packed), as last told. */
	Dynamic: Float32Array;
	/** Retained with its data while a newer tick may replace the target. */
	DynamicState: FSdfDynamicState | undefined;
	/** They changed since their chunks were last meshed for the physics. */
	DynamicDirty: boolean;
	/**
	 * One remesh: new geometry and the old surface it replaces travel together.
	 */
	DynamicBatch: {
		Built: FSdfPhysicsChunk[];
		Removed: string[];
		State: FSdfDynamicState | undefined;
	} | null;
	/** Chunks the physics has with dynamic edits in them now. */
	Touched: Set<string>;
	/** When the physics' chunks were last asked for (ms). */
	DynamicAt: number;
	/** The mesh tier's cell size. */
	CellSize: number;
	/**
	 * The "chunks" messages the physics hasn't taken yet, oldest first (it
	 * takes them in order): whether each was of the moving edits.
	 */
	Unacked: boolean[];
	/** When the pool was last seen to (ms). */
	PoolAt: number;
	/** The physics takes the chunks of the levels below this. */
	PhysicsLevels: number;
}

/**
 * The physics' chunks under dynamic edits are meshed again at most this many
 * times a second (and only once the last ones are back).
 */
const DynamicPhysicsHz = 20;

/**
 * What the SDF worker does (its file only wires the ports): the world of the
 * loaded scene - the baked base and a replica of the game's recent edits,
 * folds included - a pool of mesh workers around the focus, and answers to
 * GameLogic's questions. Every game frame's tick applies the edits, moves
 * the focus and passes the meshes that came back to the render worker and,
 * as triangles, to the physics worker. It keeps the latest meshes, so a
 * physics world recreated by a scene load gets them all again.
 */
export class CSSdfWorkerHost {
	private _loaded: FSdfLoadedState | null = null;

	private _pump: ReturnType<typeof setTimeout> | null = null;

	private _paused = false;

	private _focus: [number, number, number] = [0, 0, 0];

	/** Continue bounded work without waiting for another rendered frame. */
	private SchedulePumpInternal( epoch: number ): void {
		if ( this._pump !== null || this._loaded?.Epoch !== epoch
			|| ( this._paused && this._loaded.Meshed ) ) {
			return;
		}
		this._pump = setTimeout( () => {
			this._pump = null;
			if ( this._loaded?.Epoch === epoch ) {
				this.TickInternal( {
					Type: "tick", Focus: this._focus,
					Delta: null, Dynamic: null,
				} );
			}
		}, this._options.PoolMs ?? 4 );
	}

	/** The scene being loaded (its base still being fetched or baked). */
	private _epoch = 0;

	/** Ticks that came while the scene loaded: applied once it has. */
	private _waiting: Array<Extract<FToSdfWorker, { Type: "tick"; }>> = [];

	/** A scene's world is loading (ticks wait for it). */
	private _loading = false;

	/** The latest mesh of each chunk (what the physics gets again). */
	private readonly _meshes = new Map<string, FSdfChunk>();

	/** Latest mesh per key waiting for its sampled field revision. */
	private readonly _pendingVolume = new Map<string, FSdfChunk>();

	public constructor(
		private readonly _ports: ISdfHostPorts,
		private readonly _options: FSdfHostOptions,
	) {
	}

	/** The world of the loaded scene, if any. */
	public get World(): CSSdfWorld | null {
		return this._loaded?.World ?? null;
	}

	public async HandleGameLogic( message: FToSdfWorker ): Promise<void> {
		switch ( message.Type ) {
			case "load":
				await this.LoadInternal( message.Epoch, message.Scene );
				break;
			case "set-paused":
				this._paused = message.Paused;
				if ( this._paused && this._loaded?.Meshed ) {
					this.CancelPumpInternal();
				} else if ( this._loaded ) {
					this.SchedulePumpInternal( this._loaded.Epoch );
				}
				if ( message.Token !== undefined ) {
					this._ports.ToGameLogic( {
						Type: "pause-ready", Token: message.Token,
					} );
				}
				break;
			case "tick":
				if ( this._loaded?.Epoch === this._epoch ) {
					this.TickInternal( message );
				} else if ( this._loading ) {
					// (while a world loads; with none, nothing is kept - a
					// scene without SDF would pile up a tick a frame)
					this._waiting.push( message );
				}
				break;
			case "query":
				this._ports.ToGameLogic( {
					Type: "result",
					Id: message.Id,
					Result: this.AnswerInternal( message.Query ),
				} );
				break;
		}
	}

	public HandlePhysics( message: FPhysicsToSdf ): void {
		if ( message.Type === "taken" ) {
			if ( this._loaded?.Epoch === message.Epoch ) {
				this._loaded.Unacked.shift();
				this.SchedulePumpInternal( message.Epoch );
			}
			return;
		}
		if ( this._loaded ) {
			this._loaded.DynamicDirty = true;
			this.SendPhysicsInternal(
				this._loaded.Epoch,
				[ ...this._meshes.values() ].map( PhysicsChunk ),
				[],
			);
		}
	}

	public HandleRender( message: FRenderToSdf ): void {
		if ( this._loaded?.Epoch === message.Epoch ) {
			this._ports.ToGameLogic( message );
		}
	}

	private CancelPumpInternal(): void {
		if ( this._pump !== null ) {
			clearTimeout( this._pump );
			this._pump = null;
		}
	}

	private async LoadInternal(
		epoch: number,
		scene: FSdfSceneDescriptor | null,
	): Promise<void> {
		this.CancelPumpInternal();
		this._epoch = epoch;
		this._waiting = [];
		this._loading = scene !== null;
		this._loaded?.Pool.Dispose();
		this._loaded?.Volume?.Dispose();
		this._loaded = null;
		this._meshes.clear();
		this._pendingVolume.clear();
		this._ports.ToRender( {
			Type: "begin",
			Epoch: epoch,
			Settings: scene
				? {
					Shadows: scene.Shadows ?? true,
					...scene.Grass ? { Grass: scene.Grass } : {},
					...( "Analytic" in scene.Base
						&& ( scene.Base.Analytic.Kind === "Formula"
							|| scene.Base.Analytic.Kind === "Mandelbulb" )
						? { PointLevel: 0 } : {} ),
				}
				: null,
		}, [] );
		this._ports.ToPhysics( {
			Type: "begin",
			Epoch: epoch,
			Layer: scene?.Layer ?? 1,
			Mask: scene?.Mask ?? -1,
		}, [] );
		if ( !scene ) {
			this._ports.ToGameLogic(
				{ Type: "loaded", Epoch: epoch, Error: null },
			);
			return;
		}

		let base: ISdfFoldBase;

		try {
			base = await this.BaseInternal( scene );
		} catch ( error ) {
			this._ports.ToGameLogic( {
				Type: "loaded",
				Epoch: epoch,
				Error: ( error as Error ).message,
			} );
			this._loading = false;
			this._waiting = [];
			return;
		}
		if ( epoch !== this._epoch ) {
			return; // another scene came meanwhile
		}

		// a replica: the game's own list folds, the folds come in its deltas
		const world = new CSSdfWorld( base, { MaxEdits: Infinity } );

		this._loaded = {
			Epoch: epoch,
			World: world,
			Pool: new CSSdfMeshWorkers( world, {
				CellSize: scene.CellSize ?? 0.25,
				ChunkCells: scene.ChunkCells ?? 16,
				Radius: scene.Radius ?? 2,
				Levels: scene.Levels ?? 1,
				...this._options.Workers !== undefined
					? { Workers: this._options.Workers }
					: {},
			}, this._options.Spawn ),
			Meshed: false,
			Volume: null,
			VolumeVersion: world.Edits.Version,
			Dynamic: new Float32Array( 0 ),
			DynamicState: undefined,
			DynamicDirty: false,
			DynamicBatch: null,
			Touched: new Set(),
			DynamicAt: -Infinity,
			CellSize: scene.CellSize ?? 0.25,
			Unacked: [],
			PoolAt: -Infinity,
			PhysicsLevels: scene.PhysicsLevels ?? 2,
		};
		// on the surface if asked (and found): meshed first, told the game
		const place = scene.StartOnSurface
			? FindStandingPlace(
				world.Field,
				scene.Start ?? [ 0, 0, 0 ],
				scene.StartOnSurface === true ? {} : scene.StartOnSurface,
			)
			: null;
		const start = place?.Position ?? scene.Start ?? [ 0, 0, 0 ];

		this._focus = [ ...start ];
		this._loaded.Pool.OnReady = () => this.SchedulePumpInternal( epoch );
		this._loaded.Pool.CenterOn( ...start );
		this._loaded.Volume = this.SampleVolumeInternal( world, scene, start );
		this._ports.ToGameLogic( {
			Type: "loaded",
			Epoch: epoch,
			Error: null,
			Start: place ? start : null,
		} );
		for ( const tick of this._waiting.splice( 0 ) ) {
			this.TickInternal( tick );
		}
		this._loading = false;
		this.SchedulePumpInternal( epoch );
	}

	/**
	 * The base sampled over its box for the renderer (the dynamic edits'
	 * proxies and the meshes' occlusion read it), and sent.
	 */
	private SampleVolumeInternal(
		world: CSSdfWorld,
		scene: FSdfSceneDescriptor,
		start: readonly [ number, number, number ],
	): CSDenseSdfGrid | null {
		const texels = scene.VolumeTexels ?? 128;

		if ( texels <= 0 ) {
			return null;
		}

		const bounds = world.Base instanceof CSSdfBakedLayer
			? world.Base.Bounds
			: CreateAabb( ...scene.VolumeBounds ?? [
				start[0] - 32,
				start[1] - 32,
				start[2] - 32,
				start[0] + 32,
				start[1] + 32,
				start[2] + 32,
			] );
		const volume = new CSDenseSdfGrid( world.Field, bounds, texels );

		this.SendVolumeInternal( this._epoch, volume );
		this._loaded!.Pool.SetVolume( bounds, texels, volume );
		// Queries read world.Field; the replica owns all subsequent sampling.
		volume.Dispose();
		return volume;
	}

	/** The initial sampled volume to the renderer. */
	private SendVolumeInternal(
		epoch: number,
		volume: CSDenseSdfGrid,
	): void {
		const part = ReorientVolume( {
			Data: volume.Data,
			Resolution: volume.Resolution,
			Min: volume.Min,
			Spacing: volume.Spacing,
			Range: volume.Range,
		}, "blender" );

		this._ports.ToRender( {
			Type: "volume",
			Epoch: epoch,
			Volume: part,
		}, [ part.Data.buffer as ArrayBuffer ] );
	}

	private async BaseInternal( scene: FSdfSceneDescriptor ): Promise<ISdfFoldBase> {
		if ( "Analytic" in scene.Base ) {
			return new CSSdfSparseLayer(
				scene.Base.Analytic,
				scene.Base.Spacing ?? 0.1,
			);
		}
		if ( "Url" in scene.Base ) {
			return CSSdfBakedLayer.Deserialize(
				await this._options.Fetch( scene.Base.Url ),
			);
		}

		const bake = scene.Base.Bake;
		const edits = new CSSdfEditList();

		for ( const edit of bake.Edits ) {
			edits.Add( edit );
		}
		return CSSdfBakedLayer.Bake(
			new CSSdfField(
				edits,
				bake.Ground === undefined || bake.Ground === null
					? null
					: new CSSdfGroundPlane( bake.Ground ),
			),
			{ Bounds: CreateAabb( ...bake.Bounds ), Spacing: bake.Spacing },
		);
	}

	private TickInternal( message: Extract<FToSdfWorker, { Type: "tick"; }> ): void {
		const loaded = this._loaded!;
		const { World: world, Pool: pool, Epoch: epoch } = loaded;
		this._focus = message.Focus;

		if ( message.Delta ) {
			world.Edits.ApplyDelta( message.Delta );
		}
		if ( message.Impacts ) {
			for ( const impact of message.Impacts ) {
				if ( impact.Epoch === epoch ) {
					this._ports.ToRender( {
						Type: "impact", Epoch: epoch, Token: impact.Token,
						Version: world.Edits.Version,
						Keys: pool.AffectedKeys( impact.Bounds ),
					}, [] );
				}
			}
		}
		if ( message.Dynamic ) {
			loaded.Dynamic = message.Dynamic;
			loaded.DynamicState = message.DynamicState;
			loaded.DynamicDirty = true;
		}

		// Let initial terrain and colliders finish so scene loads can settle.
		if ( this._paused && loaded.Meshed ) {
			return;
		}
		const now = performance.now();

		if ( now - loaded.PoolAt < ( this._options.PoolMs ?? 4 ) ) {
			this.SchedulePumpInternal( epoch );
			return; // the next one takes this one's edits along
		}
		loaded.PoolAt = now;
		pool.CenterOn( ...message.Focus );
		const volume = pool.TakeVolume();

		if ( volume ) {
			loaded.VolumeVersion = volume.Version;
			if ( volume.Volumes.length > 0 ) {
				const parts = volume.Volumes.map(
					( part ) => ReorientVolume( part, "blender" ),
				);
				this._ports.ToRender( {
					Type: "volumes", Epoch: epoch, Volumes: parts,
				}, parts.map( ( part ) => (
					part.Data.buffer as ArrayBuffer
				) ) );
			}
		}

		const update = pool.Update();

		if ( loaded.Volume ) {
			for ( const chunk of update.Built ) {
				this._pendingVolume.set( chunk.Key, chunk );
			}
			for ( const key of update.Removed ) {
				this._pendingVolume.delete( key );
			}
			update.Built = [];
			for ( const [ key, chunk ] of this._pendingVolume ) {
				if ( chunk.Version <= loaded.VolumeVersion ) {
					update.Built.push( chunk );
					this._pendingVolume.delete( key );
				}
			}
			update.Remaining += this._pendingVolume.size;
		}
		this.PublishInternal( epoch, update );
		this.MeshDynamicInternal( loaded );
		if ( !loaded.Meshed && update.Remaining === 0
			&& loaded.Unacked.length === 0 && pool.PhysicsIdle ) {
			loaded.Meshed = true;
			this._ports.ToRender( { Type: "meshed", Epoch: epoch }, [] );
			this._ports.ToGameLogic( { Type: "meshed", Epoch: epoch } );
		}
	}

	/** Sends the meshes that came back to the render and physics workers. */
	private PublishInternal( epoch: number, update: FSdfMeshChunksUpdate ): void {
		if ( update.Built.length === 0 && update.Removed.length === 0 ) {
			return;
		}
		for ( const key of update.Removed ) {
			this._meshes.delete( key );
		}
		for ( const chunk of update.Built ) {
			this._meshes.set( chunk.Key, chunk );
		}

		const render = update.Built.map( CopyChunk );
		const touched = this._loaded!.Touched;
		// a chunk the physics has with dynamic edits keeps that mesh: it is
		// meshed again with them instead
		const near = update.Built.filter(
			( chunk ) => chunk.Level! < this._loaded!.PhysicsLevels,
		);
		const physics = near
			.filter( ( chunk ) => !touched.has( chunk.Key ) )
			.map( PhysicsChunk );

		if ( physics.length < near.length ) {
			this._loaded!.DynamicDirty = true;
		}

		this._ports.ToRender( {
			Type: "chunks",
			Epoch: epoch,
			Built: render,
			Removed: update.Removed,
		}, render.flatMap( ( chunk ) => [
			chunk.Mesh.Positions.buffer,
			chunk.Mesh.Normals.buffer,
			chunk.Mesh.Ao.buffer,
			chunk.Mesh.MaterialIds.buffer,
			chunk.Mesh.MaterialIdsB.buffer,
			chunk.Mesh.MaterialMix.buffer,
			chunk.Mesh.Indices.buffer,
		] ) );
		this.SendPhysicsInternal( epoch, physics, update.Removed );
	}

	/**
	 * The dynamic edits the physics feels (plan: a moving hole the balls fall
	 * into): the chunks they reach are meshed for the physics alone, with
	 * them, as the last such meshes are back (at most DynamicPhysicsHz); a
	 * chunk they left gets its own mesh back. Nothing of it is drawn or
	 * written into the world.
	 */
	private MeshDynamicInternal( loaded: FSdfLoadedState ): void {
		const pool = loaded.Pool;
		const batch = loaded.DynamicBatch;

		if ( batch ) {
			batch.Built.push( ...pool.TakePhysics().map( PhysicsChunk ) );
			if ( !pool.PhysicsIdle ) {
				return;
			}
			loaded.DynamicBatch = null;
			this.SendPhysicsInternal(
				loaded.Epoch, batch.Built, batch.Removed, true, batch.State,
			);
		}

		const now = performance.now();

		// the physics must have taken what it was sent: never a queue of
		// chunks it can't build as fast as they come
		if ( !loaded.DynamicDirty || !pool.PhysicsIdle
		|| loaded.Unacked.includes( true )
			|| now - loaded.DynamicAt < 1000 / DynamicPhysicsHz ) {
			return;
		}
		loaded.DynamicDirty = false;
		loaded.DynamicAt = now;

		const dynamic = new CSSdfDynamicEdits();
		const jobs = new Map<string, FSdfChunkJob>();
		// a texel or two more: the mesh's cells sample past their chunk
		const margin = 2 * loaded.CellSize;

		dynamic.Load( loaded.Dynamic );
		for ( const edit of dynamic.Edits ) {
			const reach = CSSdfDynamicEdits.Reach( edit, margin );

			for ( const job of reach ? pool.ChunksIn( reach ) : [] ) {
				if ( job.Level < loaded.PhysicsLevels ) {
					jobs.set( job.Key, job );
				}
			}
		}

		// chunks left behind get their own meshes back
		const restored: FSdfPhysicsChunk[] = [];
		const removed: string[] = [];

		for ( const key of loaded.Touched ) {
			if ( jobs.has( key ) ) {
				continue;
			}

			const own = this._meshes.get( key );

			if ( own ) {
				restored.push( PhysicsChunk( own ) );
			} else {
				removed.push( key );
			}
		}
		loaded.Touched = new Set( jobs.keys() );
		pool.MeshPhysics( [ ...jobs.values() ], loaded.Dynamic );
		if ( jobs.size > 0 ) {
			loaded.DynamicBatch = {
				Built: restored, Removed: removed, State: loaded.DynamicState,
			};
		} else if ( restored.length > 0 || removed.length > 0
			|| loaded.DynamicState ) {
			this.SendPhysicsInternal(
				loaded.Epoch, restored, removed, true, loaded.DynamicState,
			);
		}
	}

	private SendPhysicsInternal(
		epoch: number,
		built: FSdfPhysicsChunk[],
		removed: string[],
		moving = false,
		state?: FSdfDynamicState,
	): void {
		this._loaded?.Unacked.push( moving );
		this._ports.ToPhysics( {
			Type: "chunks",
			Epoch: epoch,
			Built: built,
			Removed: removed,
			Atomic: moving,
			...state ? { DynamicState: state } : {},
		}, built.flatMap( ( chunk ) => [
			chunk.Positions.buffer,
			chunk.Indices.buffer,
		] ) );
	}

	private AnswerInternal( query: FSdfQuery ): FSdfQueryResult {
		const field = this._loaded?.World.Field;

		if ( !field ) {
			return null;
		}
		if ( query.Kind === "raycast" ) {
			return field.Raycast( query.Origin, query.Dir, query.TMax );
		}
		if ( query.Kind === "standing" ) {
			return FindStandingPlace( field, query.Near, query.Options );
		}

		const [ x, y, z ] = query.Point;

		return {
			Distance: field.Distance( x, y, z ),
			MaterialId: field.LastMaterial,
		};
	}
}

/** A chunk with its own copies of the buffers (to hand over). */
function CopyChunk( chunk: FSdfChunk ): FSdfRenderChunk {
	const mesh = chunk.Mesh;

	return {
		...chunk,
		Basis: "blender",
		Mesh: {
			Positions: CopyBlenderVectors( mesh.Positions ),
			Normals: CopyBlenderVectors( mesh.Normals ),
			Ao: mesh.Ao.slice(),
			MaterialIds: mesh.MaterialIds.slice(),
			MaterialIdsB: mesh.MaterialIdsB.slice(),
			MaterialMix: mesh.MaterialMix.slice(),
			Indices: mesh.Indices.slice(),
		},
	};
}

function CopyBlenderVectors( source: Float32Array ): Float32Array {
	const target = new Float32Array( source.length );

	for ( let at = 0; at < source.length; at += 3 ) {
		target[at] = source[at]!;
		target[at + 1] = -source[at + 2]!;
		target[at + 2] = source[at + 1]!;
	}
	return target;
}

function PhysicsChunk( chunk: FSdfChunk ): FSdfPhysicsChunk {
	// the skirts hang in the solid: nothing to collide with
	return {
		Key: chunk.Key,
		Basis: "blender",
		Positions: CopyBlenderVectors( chunk.Mesh.Positions ),
		Indices: chunk.Mesh.Indices.slice( 0, chunk.Mesh.SkirtFrom ),
	};
}

/** @deprecated Use CSSdfWorkerHost. */
export { CSSdfWorkerHost as SdfWorkerHost };

/** @deprecated Use ISdfHostPorts. */
export type SdfHostPorts = ISdfHostPorts;

/** @deprecated Use FSdfHostOptions. */
export type SdfHostOptions = FSdfHostOptions;
