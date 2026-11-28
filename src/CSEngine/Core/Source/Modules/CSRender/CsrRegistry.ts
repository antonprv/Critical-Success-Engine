// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CreateStaticModelDraw,
	ModelCollisionPoints,
	CsInstances,
	type CsModels,
	CsScene,
	type GpuInstanceUpload,
	type CsInstanceInfo,
	type CsModel,
	type CsShape,
} from "@cse/render";
import { DoubleSide, type Material, type Texture } from "three/webgpu";
import type {
	CSPhysicsSnapshotWindow,
} from "../../Workers/Render/PhysicsSnapshotWindow";
import { CSLogger } from "../../Logging/Logger";
import { ERendMesh } from "../../Workers/Common/CommonEnums";
import type {
	FMeshDescriptor, FSurfaceLightmap,
} from "../../Workers/Protocol/RenderGameLogicProtocol";
import {
	TRANSFORM_STRIDE,
	type FFlatTransform,
} from "../../Workers/Protocol/TransformProtocol";
import type {
	IWorkerRegistry,
} from "../../Workers/Render/WorkerRender";

import { CsrModelCache } from "./CsrModelCache";
import { CsrPhysicsPoses } from "./CsrPhysicsPoses";
import { CsrPoolFrame } from "./CsrPoolFrame";

type FTuple3 = [number, number, number];

/** Keep legacy mesh-local geometry while its world pose uses Blender axes. */
function WriteMeshPose( source: ArrayLike<number>, at: number, target: number[] | Float64Array, to: number ): void {
	const x = source[at + 3]!;
	const y = source[at + 4]!;
	const z = source[at + 5]!;
	const w = source[at + 6]!;
	const s = Math.SQRT1_2;
	target[to] = source[at]!;
	target[to + 1] = source[at + 1]!;
	target[to + 2] = source[at + 2]!;
	target[to + 3] = ( x + w ) * s;
	target[to + 4] = ( y + z ) * s;
	target[to + 5] = ( z - y ) * s;
	target[to + 6] = ( w - x ) * s;
}

/**
 * A primitive: a shape with sizes that one pool (one InstancedMesh) draws
 * for every entity that has it.
 */
type FPrimitiveMesh = Exclude<
	FMeshDescriptor,
	{ shape: ERendMesh.Triangles | ERendMesh.Gltf | ERendMesh.Light; }
>;

/**
 * Where an entity is drawn: an instance of a pool; the scene's own entity (a
 * triangle soup, a model); or a model still loading (the token tells a
 * spawn that came after it).
 */
type FRegistryEntry =
	| { Pool: CsInstances; Slot: number; Release?: () => void; }
	| { Own: true; }
	| { Light: true; }
	| { Loading: true; Pose: FFlatTransform; };

const DefaultColor: FTuple3 = [ 0.75, 0.78, 0.82 ];

/**
 * The engine's entities in a CsScene:
 * primitives of one shape and size share one pool of instances (one draw
 * call for all). Bound triangle soups and eligible static models use private
 * instance draws. Other models remain scene-owned. Models are loaded once per
 * address; their completed spawn is reported through
 * {@link OnGltfLoaded}).
 */
export class CsrRegistry implements IWorkerRegistry {
	public OnGltfLoaded?: ( entityId: number ) => void;

	public Dispatch?: ( run: () => void ) => void;

	private readonly _entries = new Map<number, FRegistryEntry>();

	/**
	 * The entries again by the entity's slot (the logic's pose slot: dense,
	 * its own while it lives) and its id: a frame names its poses by slot,
	 * read by index - no lookup a pose.
	 */
	private readonly _bySlot: ( FRegistryEntry | undefined )[] = [];

	private readonly _idBySlot: number[] = [];

	private readonly _slotOf = new Map<number, number>();

	private readonly _drawPose = new Float64Array( 7 );

	private readonly _physicsPoses: CsrPhysicsPoses;

	public BindPhysicsPoses( records: Float64Array, count: number ): void {
		this._physicsPoses.BindPhysicsPoses( records, count );
	}

	public ApplyPhysicsPoses(
		snapshots: CSPhysicsSnapshotWindow, frameId: number, epoch: number,
		logicalStep: number, rawStep: number,
	): void {
		this._physicsPoses.ApplyPhysicsPoses(
			snapshots, frameId, epoch, logicalStep, rawStep,
		);
	}

	private HasPhysicsMeshInternal( slot: number, id: number | undefined ): boolean {
		const entry = this._bySlot[slot];

		return !!entry && this._idBySlot[slot] === id
			&& !( "Loading" in entry ) && !( "Light" in entry );
	}

	public CanUsePhysicsPose(
		slot: number, id: number, version: number, epoch: number,
		logicalStep: number, rawStep: number,
	): boolean {
		return this._physicsPoses.CanUsePhysicsPose(
			slot, id, version, epoch, logicalStep, rawStep,
		);
	}

	public get PhysicsPoseResources(): Record<string, number> {
		return this._physicsPoses.PhysicsPoseResources;
	}

	/** An entity's entry, by id and by its slot. */
	private SetEntryInternal( id: number, entry: FRegistryEntry ): void {
		this._entries.set( id, entry );
		const slot = this._slotOf.get( id );

		if ( slot !== undefined ) {
			this._bySlot[slot] = entry;
		}
	}

	private readonly _pools = new Map<string, CsInstances>();

	/** Private triangle draws never enter the shared geometry arena/batch. */
	private readonly _triangles = new Set<CsInstances>();

	/** Owned model draws retain their own geometry and surface material. */
	private readonly _modelDraws = new Set<CsInstances>();

	private readonly _poolFrame: CsrPoolFrame;

	private readonly _modelCache: CsrModelCache;

	public PrepareModel( url: string ): Promise<CsModel> {
		return this._modelCache.Load( url );
	}

	public async LoadModelCollisionPoints( url: string ): Promise<number[]> {
		return ModelCollisionPoints( await this.PrepareModel( url ) );
	}

	public constructor(
		private readonly _scene: CsScene,
		makeModels: () => Promise<CsModels>,
		/** Pools of instances; without instancing, a mesh per primitive. */
		private readonly _pooled = true,
		private readonly _directPhysics = false,
		private readonly _upload: GpuInstanceUpload | null = null,
		/** Worker input uses Blender poses. Direct legacy callers can omit this. */
		private readonly _blenderPoses = false,
		private readonly _loadLightmap?: (
			source: FSurfaceLightmap, signal: AbortSignal,
		) => Promise<Texture>,
	) {
		this._physicsPoses = new CsrPhysicsPoses(
			_directPhysics, _blenderPoses, this._idBySlot,
			( slot, id ) => this.HasPhysicsMeshInternal( slot, id ),
			( slot, pose, offset ) => this.SetPoseInternal( slot, pose, offset ),
		);
		this._modelCache = new CsrModelCache( makeModels );
		this._poolFrame = new CsrPoolFrame(
			_scene, _upload, this._pools, this._triangles, this._modelDraws,
		);
	}

	public UseBatch( enabled: boolean ): void {
		this._poolFrame.UseBatch( enabled );
	}

	public Spawn(
		id: number,
		mesh: FMeshDescriptor,
		transform: FFlatTransform,
		color?: FTuple3,
		slot = -1,
	): void {
		this.Remove( id );
		if ( slot >= 0 ) {
			const previous = this._idBySlot[slot];

			if ( previous !== undefined ) {
				this.Remove( previous );
			}
			this._slotOf.set( id, slot );
			this._idBySlot[slot] = id;
			if ( mesh.shape !== ERendMesh.Light ) {
				this._physicsPoses.SeedLogicPose( slot, transform, 0 );
			}
		}
		if ( this._blenderPoses && mesh.shape !== ERendMesh.Light ) {
			const drawPose: FFlatTransform = [...transform];
			WriteMeshPose( transform, 0, drawPose, 0 );
			transform = drawPose;
		}
		switch ( mesh.shape ) {
			case ERendMesh.Triangles: {
				const bind = mesh.lightmapUvs && mesh.lightmap
					? this.BindLightmapInternal( mesh.lightmap ) : undefined;
				const shape = {
					Kind: "Triangles" as const, Vertices: mesh.vertices,
					...( mesh.lightmapUvs === undefined ? {}
						: { LightmapUvs: mesh.lightmapUvs } ),
				};

				if ( this._pooled && this._upload && slot >= 0 ) {
					this.SpawnTriangleInternal(
						id,
						shape,
						transform,
						color,
						slot,
						bind,
					);
					return;
				}
				this._scene.Spawn(
					id,
					shape,
					transform,
					color ?? DefaultColor,
					"Lambert",
					{ DoubleSided: color !== undefined },
					bind,
				);
				this.SetEntryInternal( id, { Own: true } );
				return;
			}
			case ERendMesh.Gltf:
				this.SpawnModelInternal(
					id,
					`${ mesh.rootUrl }${ mesh.sceneFilename }`,
					transform,
					slot,
					mesh.scale,
				);
				return;
			case ERendMesh.Light: {
				const at: FTuple3 = [ transform[0], transform[1], transform[2] ];
				const shared = {
					Color: color ?? [ 1, 1, 1 ] as FTuple3,
					Intensity: mesh.intensity,
					Range: mesh.range,
				};

				this._scene.Lights.Add( id, mesh.kind === "Spot"
					? {
						...shared,
						Kind: "Spot",
						Position: at,
						Direction: [ 0, 0, -1 ],
						Angle: mesh.angle ?? Math.PI / 6,
						Penumbra: mesh.penumbra ?? 0,
					}
					: { ...shared, Kind: "Point", Position: at } );
				this._scene.Lights.SetPose( id, transform );
				this.SetEntryInternal( id, { Light: true } );
				return;
			}
			default: {
				if ( !this._pooled ) {
					this._scene.Spawn(
						id,
						CsrRegistry.Shape( mesh ),
						transform,
						color ?? DefaultColor,
					);
					this.SetEntryInternal( id, { Own: true } );
					return;
				}
				const pool = this.PoolInternal(
					mesh,
					slot >= 0 && this._upload !== null,
				);

				this.SetEntryInternal( id, {
					Pool: pool,
					Slot: pool.Add(
						id,
						transform,
						color ?? DefaultColor,
						slot,
					),
				} );
			}
		}
	}

	public Remove( id: number ): void {
		const entry = this._entries.get( id );

		if ( !entry ) {
			return;
		}
		this._entries.delete( id );
		const slot = this._slotOf.get( id );

		if ( slot !== undefined ) {
			this._slotOf.delete( id );
			this._bySlot[slot] = undefined;
			delete this._idBySlot[slot];
			this._physicsPoses.RemoveSlot( slot );
		}
		if ( "Pool" in entry ) {
			const moved = entry.Pool.Remove( entry.Slot );

			if ( moved !== null ) {
				( this._entries.get( moved ) as {
					Slot: number;
				} ).Slot = entry.Slot;
			}
			entry.Release?.();
		} else if ( "Own" in entry ) {
			this._scene.Remove( id );
		} else if ( "Light" in entry ) {
			this._scene.Lights.Remove( id );
		}
	}

	public SetVisible( id: number, visible: boolean ): void {
		const entry = this._entries.get( id );

		if ( entry && "Pool" in entry ) {
			entry.Pool.SetVisible( entry.Slot, visible );
		} else if ( entry && "Light" in entry ) {
			this._scene.Lights.SetVisible( id, visible );
		} else {
			this._scene.SetVisible( id, visible );
		}
	}

	public SetColor( id: number, color: FTuple3 ): void {
		const entry = this._entries.get( id );

		if ( entry && "Pool" in entry ) {
			entry.Pool.SetColor( entry.Slot, color );
		} else if ( entry && "Light" in entry ) {
			this._scene.Lights.SetColor( id, color );
		} else {
			this._scene.SetColor( id, color );
		}
	}

	/** What draws an entity, for tests and tools (null: nothing yet). */
	public Describe( id: number ): ( CsInstanceInfo & { Batched: boolean; } )
		| null {
		const entry = this._entries.get( id );

		if ( entry && "Pool" in entry ) {
			return {
				...entry.Pool.Describe( entry.Slot ),
				Batched: !entry.Release,
			};
		}
		return null;
	}

	public Clear(): void {
		for ( const [ id, entry ] of this._entries ) {
			if ( "Pool" in entry ) {
				entry.Release?.();
			}
			if ( "Light" in entry ) {
				this._scene.Lights.Remove( id );
			}
		}
		this._scene.Clear();
		for ( const pool of this._pools.values() ) {
			pool.Dispose();
		}
		this._pools.clear();
		this._entries.clear();
		this._bySlot.length = 0;
		this._idBySlot.length = 0;
		this._slotOf.clear();
		this._physicsPoses.Clear();
	}

	/**
	 * `view` is TRANSFORM_STRIDE-wide float64 groups: [slot, position,
	 * rotation]; read in place, nothing allocated for a pooled entity.
	 */
	public ApplyTransformBatch( view: Float64Array, count: number ): void {
		if ( this._directPhysics ) {
			this.ApplyFallbackBatchInternal( view, count );
			return;
		}
		// Keep diagnostics outside the ordinary per-entity loop, including
		// its pool call: adding fallback work here can prevent hot inlining.
		for ( let entity = 0; entity < count; entity++ ) {
			const base = entity * TRANSFORM_STRIDE;
			const slot = view[base]!;
			const entry = this._bySlot[slot];

			if ( !entry ) {
				continue;
			}
			const id = this._idBySlot[slot]!;

			if ( this._blenderPoses && !( "Light" in entry ) ) {
				WriteMeshPose( view, base + 1, view, base + 1 );
			}

			if ( "Pool" in entry ) {
				entry.Pool.SetPose(
					entry.Slot,
					view[base + 1]!, view[base + 2]!, view[base + 3]!,
					view[base + 4]!, view[base + 5]!, view[base + 6]!,
					view[base + 7]!,
				);
			} else if ( "Light" in entry ) {
				this._scene.Lights.SetPose( id, view, base + 1 );
			} else if ( "Loading" in entry ) {
				for ( let k = 0; k < 7; k++ ) {
					entry.Pose[k] = view[base + 1 + k]!;
				}
			} else {
				this._scene.SetPose( id, view, base + 1 );
			}
		}
	}

	private ApplyFallbackBatchInternal( view: Float64Array, count: number ): void {
		for ( let entity = 0; entity < count; entity++ ) {
			const base = entity * TRANSFORM_STRIDE;
			// Frame slots come from Int32Array. Keep the typed-array key an
			// integer before copying the fallback, rather than a boxed double.
			const slot = view[base]! | 0;

			if ( slot !== view[base] ) {
				continue;
			}
			const entry = this._bySlot[slot];

			if ( !entry ) {
				continue;
			}
			if ( !( "Light" in entry ) ) {
				this._physicsPoses.RememberFallback( slot, view, base + 1 );
			}
			if ( !this._physicsPoses.HasDirect( slot ) ) {
				// Keep the ordinary pooled frame path in place. Passing seven
				// doubles through another helper can prevent its hot inlining.
				if ( "Pool" in entry && !this._blenderPoses ) {
					entry.Pool.SetPose(
						entry.Slot,
						view[base + 1]!, view[base + 2]!, view[base + 3]!,
						view[base + 4]!, view[base + 5]!, view[base + 6]!,
						view[base + 7]!,
					);
				} else {
					this.SetPoseInternal( slot, view, base + 1 );
				}
			}
		}
	}

	private SetPoseInternal( slot: number, view: Float64Array, at: number ): void {
		const entry = this._bySlot[slot]!;
		const id = this._idBySlot[slot]!;

		if ( this._blenderPoses && !( "Light" in entry ) ) {
			WriteMeshPose( view, at, this._drawPose, 0 );
			view = this._drawPose;
			at = 0;
		}

		if ( "Pool" in entry ) {
			entry.Pool.SetPose(
				entry.Slot, view[at]!, view[at + 1]!, view[at + 2]!,
				view[at + 3]!, view[at + 4]!, view[at + 5]!, view[at + 6]!,
			);
		} else if ( "Light" in entry ) {
			this._scene.Lights.SetPose( id, view, at );
		} else if ( "Loading" in entry ) {
			for ( let k = 0; k < 7; k++ ) {
				entry.Pose[k] = view[at + k]!;
			}
		} else {
			this._scene.SetPose( id, view, at );
		}
	}

	/** A model at an address: loaded once, then a copy per entity. */
	private SpawnModelInternal(
		id: number,
		url: string,
		transform: FFlatTransform,
		slot: number,
		scale?: FTuple3,
	): void {
		const loading = {
			Loading: true as const,
			Pose: [...transform] as FFlatTransform,
		};
		const model = this.PrepareModel( url );
		this.SetEntryInternal( id, loading );
		model.then( ( loaded ) => {
			const apply = (): void => {
				// Recheck on execution: Clear/remove may precede this task.
				if ( this._entries.get( id ) !== loading ) {
					return;
				}
				try {
					if ( scale || !this.SpawnStaticModelInternal(
						id,
						loaded,
						loading.Pose,
						slot,
					) ) {
						this._scene.SpawnModel( id, loaded, loading.Pose, scale );
						this.SetEntryInternal( id, { Own: true } );
					}
				} catch ( error ) {
					this.Remove( id );
					CSLogger.LogError(
						`[CSRender] the model ${ url } could not `
							+ `spawn: ${ String( error ) }`,
					);
					return;
				}
				this.OnGltfLoaded?.( id );
			};

			if ( this.Dispatch ) {
				this.Dispatch( apply );
			} else {
				apply();
			}
		}, ( error: Error ) => {
			CSLogger.LogError(
				`[CSRender] the model ${ url } did not `
					+ `load: ${ error.message }`,
			);
		} );
	}

	/**
	 * A supported model owns one stable-row draw; no arena or combined batch.
	 */
	private SpawnStaticModelInternal(
		id: number,
		model: CsModel,
		pose: FFlatTransform,
		slot: number,
	): boolean {
		if ( !this._pooled || !this._upload || slot < 0 ) {
			return false;
		}
		const draw = CreateStaticModelDraw(
			model, this._scene.Scene, this._scene.StaticBundle,
			this._upload, id, slot, pose, [ 1, 1, 1 ],
		);

		if ( !draw ) {
			return false;
		}
		const pool = draw.Pool;
		const material = pool.Mesh.material as Material;
		const release = (): void => {
			this._modelDraws.delete( pool );
			this._scene.ForgetMaterial( material );
			draw.Dispose();
		};

		try {
			this._scene.Shaded( material );
			this._modelDraws.add( pool );
			this.SetEntryInternal(
				id,
				{ Pool: pool, Slot: draw.Slot, Release: release },
			);
		} catch ( error ) {
			release();
			throw error;
		}
		return true;
	}

	/** One owned triangle draw, addressed by the engine render slot. */
	private SpawnTriangleInternal(
		id: number,
		shape: Parameters<typeof CsScene.Shaped>[0],
		pose: FFlatTransform,
		color: FTuple3 | undefined,
		slot: number,
		bind?: ( material: ReturnType<typeof CsScene.Lit> ) => void,
	): void {
		const geometry = CsScene.Shaped( shape );
		const material = this._scene.Shaded( CsScene.Lit() );

		if ( color !== undefined ) {
			material.side = DoubleSide;
		}
		const pool = new CsInstances(
			this._scene.Scene, geometry, material, 1, this._upload,
			this._scene.StaticBundle, true,
		);

		const release = (): void => {
			this._triangles.delete( pool );
			pool.Dispose();
			this._scene.ForgetMaterial( material );
			geometry.dispose();
			material.dispose();
		};

		try {
			const local = pool.Add( id, pose, color ?? DefaultColor, slot );

			this._triangles.add( pool );
			this.SetEntryInternal( id, { Pool: pool, Slot: local, Release: release } );
			bind?.( material );
		} catch ( error ) {
			release();
			this._slotOf.delete( id );
			delete this._idBySlot[slot];
			throw error;
		}
	}

	private BindLightmapInternal( source: FSurfaceLightmap ) {
		const load = this._loadLightmap;

		return load && ( ( material: Material & { lightMap?: Texture | null; } ) => {
			const controller = new AbortController();
			let owned: Texture | undefined;
			material.addEventListener( "dispose", () => {
				controller.abort();
				owned?.dispose();
				owned = undefined;
			} );
			void load( source, controller.signal ).then( texture => {
				if ( controller.signal.aborted ) {
					texture.dispose();
					return;
				}
				owned = texture;
				material.lightMap = texture;
				material.needsUpdate = true;
			} )
				.catch( ( error: unknown ) => {
					if ( !controller.signal.aborted ) {
						CSLogger.LogError( `[BakedLighting] ${ String( error ) }` );
					}
				} );
		} );
	}

	/** The pool of a primitive's shape and size (made on first use). */
	private PoolInternal( mesh: FPrimitiveMesh, entitySlots: boolean ): CsInstances {
		const key =
			`${ entitySlots ? "entity" : "pool" }:${ JSON.stringify( mesh ) }`;
		let pool = this._pools.get( key );

		if ( !pool ) {
			pool = new CsInstances(
				this._scene.Scene,
				CsScene.Shaped( CsrRegistry.Shape( mesh ) ),
				this._scene.Shaded( CsScene.Lit() ),
				16,
				entitySlots ? this._upload : this._upload?.Pooled ?? null,
				this._scene.StaticBundle,
				entitySlots,
			);
			pool.DrawMesh = this._pools.size;
			pool.Adopt( this._scene.Arena );
			this._pools.set( key, pool );
		}
		return pool;
	}

	/** The CSRender shape of an engine primitive. */
	public static Shape( mesh: FPrimitiveMesh ): CsShape {
		switch ( mesh.shape ) {
			case ERendMesh.Box:
				return { Kind: "Box", Size: mesh.size };
			case ERendMesh.Sphere:
				return { Kind: "Sphere", Diameter: mesh.diameter };
			case ERendMesh.Capsule:
				return {
					Kind: "Capsule",
					Radius: mesh.radius,
					Height: mesh.height,
				};
			default:
				return {
					Kind: "Cylinder",
					Diameter: mesh.diameter,
					Height: mesh.height,
				};
		}
	}
}
