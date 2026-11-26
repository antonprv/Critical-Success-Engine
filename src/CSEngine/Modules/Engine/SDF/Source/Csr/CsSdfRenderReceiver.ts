// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { SdfVolume } from "../Bricks/SdfVolume";
import type { FormulaBase } from "../Field/Formula/FormulaBase";
import type { Aabb } from "../Spatial/Aabb";
import {
	BatchedMesh,
	BoxGeometry,
	BufferAttribute,
	Mesh,
	type Material,
} from "three/webgpu";
import * as Tsl from "three/tsl";
import type { CsPassDraw, CsScene, CsShading } from "@cse/render";
import type { RenderToSdf, SdfToRender } from "../Engine/SdfProtocol";
import { MAX_DYNAMIC_EDITS, ReorientDynamicPoses } from "../Edits/SdfDynamicEdits";
import {
	CopyVolumePart, RegionOf, ReorientVolume, type SdfVolumeData,
} from "../Engine/SdfVolumeData";
import type { SdfGrassOptions } from "../Splats/GrassField";
import { CsSdfGrassLayer } from "./CsSdfGrassLayer";
import {
	CsDefaultPalette,
	CsSdfMeshLayer,
	type CsSdfMeshLayerOptions,
} from "./CsSdfMeshLayer";
import { CsSdfProxies, SdfLighting } from "./CsSdfProxies";
import { CsSdfRaymarchLayer } from "./CsSdfRaymarchLayer";
import { MaxOccluders, SdfNodes } from "./SdfTsl";

/* eslint-disable @typescript-eslint/no-explicit-any -- TSL: typed loosely */
type N = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const {
	materialColor,
	normalWorld,
	positionWorld,
	varying,
} = Tsl as unknown as Record<string, N>;

export interface CsSdfReceiverOptions extends Omit<
	CsSdfMeshLayerOptions,
	"Nodes"
> {
	/** World coordinates of the owning scene. */
	Basis?: "blender";
	/** Shadows where a scene asks for them (false: never). Default true. */
	Shadows?: boolean;
	/** The sun's shadow maps: cascades of them (1..4). Default 3. */
	ShadowCascades?: number;
	/** Texels along a side of the sun's shadow maps. Default 1024. */
	ShadowMapSize?: number;
	/**
	 * The SDF world darkens the meshes near it (its occlusion), and the
	 * meshes nearest the camera darken the world. Default true.
	 */
	Occlusion?: boolean;
	/**
	 * Meshes larger than this (a sphere's radius) don't darken the world.
	 * Default 2.
	 */
	MaxOccluderRadius?: number;
	/**
	 * How the world is drawn: the mesh tier (the chunks, the dynamic edits'
	 * hulls), or tier B (all of it ray marched; chunks sent are drawn as
	 * well, none need be). Default "Mesh".
	 */
	Tier?: "Mesh" | "March";
	/**
	 * Tier B starts its rays with the cone march (float render targets: not
	 * on WebGL1). Default true.
	 */
	Cone?: boolean;
	/**
	 * Compiles a mesh's shaders before it is shown (the loading screen waits).
	 * Absent: chunks draw at once and compile on the first frame.
	 */
	Compile?: ( mesh: Mesh ) => Promise<unknown>;
	/** A permanent impact's target geometry has entered the render queue. */
	OnImpact?: ( message: RenderToSdf ) => void;
}

/**
 * A scene with an SDF world: what its shaders share, and what draws its edits.
 */
interface World {
	Nodes: SdfNodes;
	/** The mesh tier's hulls of the dynamic edits (null: tier B). */
	Proxies: CsSdfProxies | null;
	/** Tier B: the whole world marched (null: the mesh tier). */
	March: CsSdfRaymarchLayer | null;
	Occlusion: CsShading | null;
	/** The grass the scene asks for (null: none), grown with its volume. */
	GrassOptions: SdfGrassOptions | null;
	Grass: CsSdfGrassLayer | null;
	Before: () => void;
	/** Tier B's cone march before the frame (CsScene.Passes). */
	Pass: ( draw: CsPassDraw ) => void;
}

/**
 * The render worker's end of the SDF worker's port, on CSRender: the chunks
 * it sends, drawn as the mesh tier (in the sun's cascaded shadows, as every
 * mesh of the scene, where the scene asks for them); the volume it samples,
 * whole, into the shaders' 3D textures; the game's dynamic edits, drawn by
 * ray-marched hulls over the chunks cut there; and the world's occlusion on
 * every entity's material; its splat grass, pressed by the scene's meshes.
 * A scene's "begin" drops the old scene's world;
 * chunks of an older scene still on their way are ignored.
 */
export class CsSdfRenderReceiver {
	private _layer: CsSdfMeshLayer;

	/** The whole volume as last sent (parts come in slices). */
	private _volume: SdfVolumeData | null = null;

	private _world: World | null = null;

	/** Restore the caller's bundle policy when the SDF world is removed. */
	private readonly _bundleWasStatic: boolean;

	private _epoch = 0;

	private readonly _spheres = new Float32Array( MaxOccluders * 4 );

	private readonly _distances = new Float64Array( MaxOccluders );

	/** The current world's shader compile (resolved: none in flight). */
	private _warm: Promise<void> = Promise.resolve();

	/** Keep the compiled variants referenced until this world is replaced. */
	private _releaseWarm: ( () => void ) | null = null;

	/** Syncs that arrived before the world existed. */
	private _waiting: Array<() => void> | null = null;

	private _meshed = false;

	private readonly _impacts: Array<{
		Token: number; Version: number; Keys: Set<string>;
	}> = [];

	private readonly _whenMeshed: Array<() => void> = [];

	public constructor(
		private readonly _scene: CsScene,
		private readonly _options: CsSdfReceiverOptions = {},
	) {
		this._layer = new CsSdfMeshLayer( _scene.Scene, null, _options );
		this._bundleWasStatic = _scene.StaticBundle.static;
	}

	public get Layer(): CsSdfMeshLayer {
		return this._layer;
	}

	/** The current scene's volume, whole (null: none yet). */
	public get Volume(): SdfVolumeData | null {
		return this._volume;
	}

	/** The current scene's shading state (null: it has no SDF world). */
	public get Nodes(): SdfNodes | null {
		return this._world?.Nodes ?? null;
	}

	/** The current scene's hulls of the dynamic edits (null: no SDF world). */
	public get Proxies(): CsSdfProxies | null {
		return this._world?.Proxies ?? null;
	}

	/**
	 * The current scene's tier-B layer (null: the mesh tier, or no SDF world).
	 */
	public get March(): CsSdfRaymarchLayer | null {
		return this._world?.March ?? null;
	}

	/** The current scene's grass (null: none, or no volume yet). */
	public get Grass(): CsSdfGrassLayer | null {
		return this._world?.Grass ?? null;
	}

	/**
	 * Resolves when this world's colour and shadow shaders have compiled.
	 * If the world has not begun yet, when the next one has.
	 */
	public Warm(): Promise<void> {
		if ( this._world ) {
			return this._warm;
		}
		return new Promise( ( resolve ) => {
			( this._waiting ??= [] ).push( resolve );
		} );
	}

	/** The first area's queued chunks are applied and its shaders compiled. */
	public Ready(): Promise<void> {
		return ( this._meshed ? Promise.resolve() : new Promise<void>(
			( resolve ) => this._whenMeshed.push( resolve ),
		) ).then( () => this._warm );
	}

	/** Takes a message; true if something to draw changed. */
	public Handle( message: SdfToRender ): boolean {
		if ( message.Type === "begin" ) {
			this._impacts.length = 0;
			this._epoch = message.Epoch;
			this._meshed = message.Settings === null;
			this.ResetInternal( message.Settings?.Shadows ?? null );
			if ( this._meshed ) {
				this.ReleaseMeshedInternal();
			}
			if ( message.Settings?.PointLevel !== undefined ) {
				this._layer.PointLevel = message.Settings.PointLevel;
			}
			if ( this._world ) {
				const grass = message.Settings?.Grass;
				this._world.GrassOptions = grass && this._options.Basis === "blender"
					? { ...grass, Bounds: [grass.Bounds[0], -grass.Bounds[3], grass.Bounds[2], -grass.Bounds[1]] }
					: grass ?? null;
			}
			return true;
		}
		if ( message.Epoch !== this._epoch ) {
			return false;
		}
		if ( message.Type === "impact" ) {
			if ( this._impacts.length === MAX_DYNAMIC_EDITS ) {
				this._impacts.shift();
			}
			this._impacts.push( {
				Token: message.Token, Version: message.Version,
				Keys: new Set( message.Keys ),
			} );
			this.CheckImpactsInternal( [] );
			return false;
		}
		if ( message.Type === "meshed" ) {
			this._meshed = true;
			this.ReleaseMeshedInternal();
			return false;
		}
		if ( message.Type === "volume" ) {
			const changed = this.TakeVolumeInternal( message.Volume );

			if ( changed ) {
				this.ScatterGrassInternal();
			}
			return changed;
		}
		if ( message.Type === "volumes" ) {
			let changed = false;

			for ( const part of message.Volumes ) {
				changed = this.TakeVolumeInternal( part ) || changed;
			}
			if ( changed ) {
				this.ScatterGrassInternal();
			}
			return changed;
		}
		this._layer.Apply( {
			Built: message.Built.map( ( chunk ) => {
				const blender = this._options.Basis === "blender";
				if ( ( chunk.Basis === "blender" ) === blender ) {
					return chunk;
				}
				const { Basis: _basis, Mesh, ...identity } = chunk;
				return {
					...identity,
					Mesh: {
						...Mesh,
						Positions: ReorientVectors( Mesh.Positions, blender ),
						Normals: ReorientVectors( Mesh.Normals, blender ),
					},
				};
			} ),
			Removed: message.Removed,
			Remaining: 0,
		} );
		this.CheckImpactsInternal( message.Removed );
		return true;
	}

	private CheckImpactsInternal( removed: readonly string[] ): void {
		for ( let index = this._impacts.length - 1; index >= 0; index-- ) {
			const impact = this._impacts[index]!;

			for ( const key of impact.Keys ) {
				if ( removed.includes( key )
					|| this._layer.RevisionOf( key ) >= impact.Version ) {
					impact.Keys.delete( key );
				}
			}
			if ( impact.Keys.size === 0 ) {
				this._impacts.splice( index, 1 );
				this._options.OnImpact?.( {
					Type: "impact", Epoch: this._epoch, Token: impact.Token,
				} );
			}
		}
	}

	/**
	 * The current scene's world is in bricks (an SdfVolume: its atlases and
	 * map, uploaded again before every frame as they change), not a dense
	 * volume (tier B; before its first frame); false without an SDF world.
	 */
	public SetBricks( volume: SdfVolume ): boolean {
		this._world?.Nodes.SetBricks( volume );
		return this._world !== null;
	}

	/**
	 * The current scene's world is a formula base (a fractal) marched over a
	 * box, not a sampled volume (tier B; before its first frame); false
	 * without an SDF world.
	 */
	public SetFormula(
		base: FormulaBase,
		box: Aabb,
		spacing: number,
	): boolean {
		this._world?.Nodes.SetFormula( base, box, spacing );
		// Every fractal level may use points when its screen footprint
		// is small.
		if ( this._world ) {
			this._layer.PointLevel = 0;
		}
		return this._world !== null;
	}

	/**
	 * The game's dynamic edits (SdfDynamicEdits.Packed); false without an
	 * SDF world to apply them to.
	 */
	public SetDynamic( packed: Float32Array, basis?: "blender" ): boolean {
		if ( !this._world ) {
			return false;
		}
		if ( ( basis === "blender" ) !== ( this._options.Basis === "blender" ) ) {
			packed = packed.slice();
			ReorientDynamicPoses( packed, this._options.Basis ?? "legacy" );
		}
		this._world.Nodes.SetDynamic( packed );
		return true;
	}

	/**
	 * Compiles the chunk material (colour and the sun's shadow) and the
	 * dynamic hulls before the chunks are shown. Without a compiler the
	 * chunks draw immediately.
	 */
	private WarmShadersInternal( hulls: Mesh | null, march: Mesh | null ): void {
		const compile = this._options.Compile;

		if ( !compile ) {
			this._warm = Promise.resolve();
			this.ReleaseWaitersInternal();
			return;
		}
		this._layer.Hold();
		const layer = this._layer;
		const geometry = new BoxGeometry( 1, 1, 1 );
		const vertices = geometry.getAttribute( "position" ).count;

		geometry.setAttribute(
			"color",
			new BufferAttribute(
				new Float32Array( vertices * 3 ).fill( 1 ),
				3,
			),
		);
		const probes = [ layer.Material, layer.CutMaterial ].filter(
			( material ): material is NonNullable<typeof material> => (
				material !== null
			),
		).map( ( material ) => {
			const probe = new BatchedMesh(
				1,
				vertices,
				geometry.index!.count,
				material,
			);

			probe.addInstance( probe.addGeometry( geometry ) );
			probe.castShadow = true;
			probe.receiveShadow = true;
			return probe;
		} );
		// compileAsync skips invisible objects. Compile visible stand-ins so
		// the actual chunks and empty splat buffer can remain held at load.
		const standins = [ hulls, march, layer.Points?.Mesh ?? null ].filter(
			( mesh ): mesh is Mesh => mesh !== null,
		).map( ( mesh ) => {
			const probe = mesh.clone( false );

			probe.visible = true;
			return probe;
		} );
		const meshes = [ ...probes, ...standins ];
		const release = (): void => {
			probes.forEach( ( probe ) => probe.dispose() );
			standins.forEach(
				( probe ) => probe.dispatchEvent( { type: "dispose" } ),
			);
			geometry.dispose();
		};

		this._warm = Promise.all(
			meshes.map(
				( mesh ) => compile( mesh )
					.then( () => undefined, () => undefined ),
			),
		).then( () => {
			if ( this._layer === layer ) {
				// Disposing the last compiled object evicts its pipeline and
				// shader programs. Retain these small, unparented probes so
				// the first real draw can reuse the warmed variants.
				this._releaseWarm = release;
				layer.Reveal();
				this.ReleaseWaitersInternal();
			} else {
				release();
			}
		} );
	}

	private ReleaseWaitersInternal(): void {
		const waiting = this._waiting;

		this._waiting = null;
		waiting?.forEach( ( resolve ) => resolve() );
	}

	private ReleaseMeshedInternal(): void {
		this._whenMeshed.splice( 0 ).forEach( ( resolve ) => resolve() );
	}

	public Dispose(): void {
		this._impacts.length = 0;
		this.ResetInternal( null );
		this._layer.Dispose();
	}

	/** Drops the old scene; `shadows` null: the new one has no SDF world. */
	private ResetInternal( shadows: boolean | null ): void {
		// Chunks, hulls, march and grass change draw ranges or visibility as
		// this frame is prepared. Their command lists must be recorded again.
		this._scene.StaticBundle.static = shadows === null
			? this._bundleWasStatic : false;
		this._scene.StaticBundle.needsUpdate = true;
		this._releaseWarm?.();
		this._releaseWarm = null;
		const old = this._world;

		if ( old ) {
			this._scene.BeforeRender.splice(
				this._scene.BeforeRender.indexOf( old.Before ),
				1,
			);
			this._scene.Passes.splice(
				this._scene.Passes.indexOf( old.Pass ),
				1,
			);
			if ( old.Occlusion ) {
				this._scene.RemoveShading( old.Occlusion );
			}
			old.Grass?.Dispose();
			old.Proxies?.Dispose();
			old.March?.Dispose();
			old.Nodes.Dispose();
		}
		this._world = null;
		this._volume = null;
		this._layer.Dispose();
		// the sun's shadows over the world and the meshes, if asked
		this._scene.Lights.SetShadows(
			shadows && ( this._options.Shadows ?? true )
				? {
					MapSize: this._options.ShadowMapSize ?? 1024,
					Cascades: this._options.ShadowCascades ?? 3,
				}
				: null,
		);
		if ( shadows === null ) {
			this._layer = new CsSdfMeshLayer(
				this._scene.StaticBundle,
				null,
				this._options,
			);
			this._warm = Promise.resolve();
			this.ReleaseWaitersInternal();
			return;
		}
		const nodes = new SdfNodes( this._options.Basis );
		const lighting = new SdfLighting();

		lighting.SetPalette( this._options.Palette ?? CsDefaultPalette );
		this._layer = new CsSdfMeshLayer(
			this._scene.StaticBundle,
			null,
			{
				...this._options,
				Nodes: nodes,
				PointLevel: this._options.PointLevel ?? 3,
			},
		);
		const marched = this._options.Tier === "March";
		// lit by the sky and the sun with its shadow maps (the point lights:
		// by the march itself); without the maps the sun by the march too,
		// its soft shadow marched
		const mapped = this._scene.Lights.Shadows;
		const lit = mapped
			? [ this._scene.Lights.Sky, this._scene.Lights.Sun ]
			: [ this._scene.Lights.Sky ];
		const proxies = marched
			? null
			: new CsSdfProxies(
				this._scene.StaticBundle,
				nodes,
				lighting,
				16,
				lit,
				!mapped,
			);
		const march = marched
			? new CsSdfRaymarchLayer(
				this._scene.StaticBundle,
				nodes,
				lighting,
				lit,
				!mapped,
				this._options.Cone ?? true,
			)
			: null;
		let last = performance.now();
		const world: World = {
			Pass: ( draw ) => march?.DrawPasses( draw, this._scene.Camera ),
			Nodes: nodes,
			Proxies: proxies,
			March: march,
			Occlusion: this._options.Occlusion ?? true
				? Occlusion( nodes )
				: null,
			GrassOptions: null,
			Grass: null,
			Before: () => {
				const now = performance.now();

				// the meshes where they are this frame (their spheres press
				// the grass and darken the world; three.js updates them only
				// as it draws)
				this._scene.Scene.updateMatrixWorld();
				lighting.From( this._scene.Lights );
				nodes.UpdateBricks();
				if ( world.Occlusion ) {
					this.CollectOccludersInternal( nodes );
				}
				proxies?.Update();
				march?.Update();
				this._layer.UpdateView(
					this._scene.Camera, this._scene.ViewportHeight,
				);
				this._layer.AssignCuts();
				world.Grass?.Update(
					( now - last ) / 1000,
					this._scene.Camera,
					( visit ) => this._scene.ForEachSphere( visit ),
				);
				last = now;
			},
		};

		this._scene.BeforeRender.push( world.Before );
		this._scene.Passes.push( world.Pass );
		this.WarmShadersInternal( proxies?.Mesh ?? null, march?.Mesh ?? null );
		if ( world.Occlusion ) {
			this._scene.AddShading( world.Occlusion );
		}
		this._world = world;
	}

	/**
	 * The MaxOccluders spheres nearest the camera among the scene's meshes
	 * (instances one by one), of a radius up to MaxOccluderRadius.
	 */
	private CollectOccludersInternal( nodes: SdfNodes ): void {
		const eye = this._scene.Camera.position;
		const largest = this._options.MaxOccluderRadius ?? 2;
		const spheres = this._spheres;
		const distances = this._distances;
		let count = 0;

		this._scene.ForEachSphere( ( x, y, z, radius ) => {
			if ( radius > largest ) {
				return;
			}
			const distance = Math.hypot( x - eye.x, y - eye.y, z - eye.z );

			if ( count === MaxOccluders && distance >= distances[count - 1]! ) {
				return;
			}
			// insertion: the farthest falls off the end when full
			let at = Math.min( count, MaxOccluders - 1 );

			while ( at > 0 && distances[at - 1]! > distance ) {
				distances[at] = distances[at - 1]!;
				spheres.copyWithin( at * 4, ( at - 1 ) * 4, at * 4 );
				at--;
			}
			distances[at] = distance;
			spheres.set( [ x, y, z, radius ], at * 4 );
			count = Math.min( count + 1, MaxOccluders );
		} );
		nodes.SetOccluders( spheres, count );
	}

	/** A volume, or the slices of it that changed, into the whole one. */
	private TakeVolumeInternal( part: SdfVolumeData ): boolean {
		part = ReorientVolume( part, this._options.Basis ?? "legacy" );
		const [ nx, ny, nz ] = part.Resolution;
		const [ x, y, z, width, height, depth ] = RegionOf( part );
		const volume = this._volume;

		if ( volume
			&& volume.Resolution.every(
				( n, i ) => n === part.Resolution[i],
			) ) {
			CopyVolumePart( volume.Data, part );
		} else if ( x !== 0 || y !== 0 || z !== 0
			|| width !== nx || height !== ny || depth !== nz ) {
			// a part of a volume not had: wait for a whole one
			return false;
		} else {
			this._volume = {
				...( part.Basis ? { Basis: part.Basis } : {} ),
				Data: part.Data.slice(), Resolution: part.Resolution,
				Min: part.Min, Spacing: part.Spacing, Range: part.Range,
			};
		}
		const world = this._world;

		if ( world ) {
			world.Nodes.SetVolume( part );
		}
		return true;
	}

	/** Grass sees the complete revision, never a partial partition. */
	private ScatterGrassInternal(): void {
		const world = this._world;

		if ( world?.GrassOptions ) {
			world.Grass ??= new CsSdfGrassLayer(
				this._scene.StaticBundle, world.Nodes, world.GrassOptions,
				this._options.Palette ?? CsDefaultPalette,
			);
			world.Grass.Scatter( this._volume! );
		}
	}
}

/**
 * The world's occlusion on an entity's material: its colour darkened per
 * vertex where the SDF world is near (two probes of the volume along the
 * normal, the dynamic edits on it), as the Babylon renderer darkens them.
 */
function ReorientVectors( source: Float32Array, blender: boolean ): Float32Array {
	const target = new Float32Array( source.length );
	for ( let at = 0; at < source.length; at += 3 ) {
		target[at] = source[at]!;
		target[at + 1] = blender ? -source[at + 2]! : source[at + 2]!;
		target[at + 2] = blender ? source[at + 1]! : -source[at + 1]!;
	}
	return target;
}

function Occlusion( nodes: SdfNodes ): CsShading {
	const visible = varying(
		nodes.VertexVolumeLight( positionWorld, normalWorld ),
	);

	return {
		Apply: ( material: Material ) => {
			( material as unknown as {
				colorNode: N;
			} ).colorNode = materialColor.mul( visible );
		},
		Remove: ( material: Material ) => {
			( material as unknown as { colorNode: N; } ).colorNode = null;
		},
	};
}
