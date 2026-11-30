// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	AnimationMixer,
	BatchedMesh,
	BundleGroup,
	Box3,
	BoxGeometry,
	CapsuleGeometry,
	Color,
	BufferGeometry,
	CylinderGeometry,
	DoubleSide,
	Float32BufferAttribute,
	FrontSide,
	InstancedMesh,
	LOD,
	LoopOnce,
	LoopRepeat,
	Matrix4,
	Mesh,
	MeshBasicNodeMaterial,
	MeshLambertNodeMaterial,
	MeshPhysicalNodeMaterial,
	MeshStandardNodeMaterial,
	NodeMaterial as ThreeNodeMaterial,
	PerspectiveCamera,
	Quaternion,
	SRGBColorSpace,
	Scene,
	SkinnedMesh,
	SphereGeometry,
	Vector3,
	type AnimationClip,
	type Camera,
	type Material,
	type Object3D,
	type RenderTarget,
	type Texture,
} from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { CsLights } from "./CsLights";
import type { CsModel } from "./CsModels";
import { MeshArena } from "./MeshArena";
import { MultiDrawList } from "./MultiDrawList";
import { BindProbeField } from "./ProbeAtlasNode.ts";

type Tuple3 = [number, number, number];

/** A shape of the engine's primitives (sizes as the physics has them). */

/** No transform (never changed). */
const Identity = new Matrix4();
/** three.js cameras look down local -Z with local +Y up. */
const BlenderCameraFrame = new Quaternion( Math.SQRT1_2, 0, 0, Math.SQRT1_2 );

export type CsShape =
	| { Kind: "Box"; Size: Tuple3; }
	| { Kind: "Sphere"; Diameter: number; }
	/** Height with the caps. */
	| { Kind: "Capsule"; Radius: number; Height: number; }
	| { Kind: "Cylinder"; Diameter: number; Height: number; }
	/** A geometry made elsewhere (a Draco one): shared, never disposed here. */
	| { Kind: "Geometry"; Geometry: BufferGeometry; }
	/**
	 * A triangle soup: x, y, z per vertex, three vertices a triangle (flat).
	 */
	| { Kind: "Triangles"; Vertices: readonly number[]; LightmapUvs?: readonly number[]; };

/** One of a batch's entities: its shape, pose and colour. */
export interface CsBatchItem {
	Shape: CsShape;
	Pose: CsPose;
	Color: Tuple3;
}

/** A level of detail: its shape, from how far the camera it is drawn. */
export interface CsLodLevel {
	Shape: CsShape;
	Distance: number;
	Color?: Tuple3;
}

/**
 * How a surface is shaded, on the node system (TSL): "Lambert" lit by the
 * scene's lights (diffuse), "Basic" its colour as it is (unlit), "Standard"
 * physically based (roughness, metalness, the environment's light),
 * "Physical" that and more (a clear coat).
 */
export type CsMaterial = "Lambert" | "Basic" | "Standard" | "Physical";

/** A surface's physically based numbers (Standard and Physical). */
export interface CsSurface {
	/** 0 a mirror to 1 matte (default 1). */
	Roughness?: number;
	/** 0 a dielectric to 1 a metal (default 0). */
	Metalness?: number;
	/** Physical: a clear coat over it, 0 to 1, and its roughness. */
	Clearcoat?: number;
	ClearcoatRoughness?: number;
	/** Light of its own, sRGB, and how bright. */
	Emissive?: Tuple3;
	EmissiveIntensity?: number;
	/** Any material: both sides drawn (a soup of triangles, say). */
	DoubleSided?: boolean;
	/** Any material: draw the polygon edges instead of the filled surface. */
	Wireframe?: boolean;
}

/** A material of the node system with a colour. */
type NodeMaterial =
	| MeshLambertNodeMaterial
	| MeshBasicNodeMaterial
	| MeshStandardNodeMaterial
	| MeshPhysicalNodeMaterial;

/**
 * Something that shades every entity's material (the SDF world's occlusion):
 * Apply puts it in a material's nodes, Remove takes it out again.
 */
export interface CsShading {
	Apply( material: Material ): void;
	Remove( material: Material ): void;
}

/** An object's materials (a mesh's one or several; none for others). */
function Materials( object: Object3D ): Material[] {
	const material = ( object as Mesh ).material;

	if ( material === undefined ) {
		return [];
	}
	return Array.isArray( material ) ? material : [ material ];
}

/** What a pass before the frame draws with (CsScene.Passes). */
export interface CsPassDraw {
	/** The frame's size in device pixels. */
	readonly Width: number;
	readonly Height: number;
	/** Draws a scene into a target, cleared to nothing first. */
	Into( target: RenderTarget, scene: Scene, camera: Camera ): void;
}

/** The environment that lights Standard and Physical surfaces (IBL). */
export type CsEnvironment = "Room" | null;

export interface CsSceneOptions {
	/** Optional scene-wide field. The caller owns the atlas. */
	ProbeLighting?: { atlas: Parameters<typeof BindProbeField>[1]; field: Parameters<typeof BindProbeField>[2]; };
	/** Blender world axes are +X right, +Y forward and +Z up. */
	Basis?: "blender";
	/**
	 * Compiles a mesh's material (the renderer's compileAsync: on WebGL2
	 * with KHR_parallel_shader_compile, not blocking the frame). Given, a new
	 * mesh is drawn with a fallback material until its own is ready - no
	 * frame waits for a shader.
	 */
	Compile?: ( mesh: Mesh ) => Promise<unknown>;
	/**
	 * How a batch is drawn: a BatchedMesh, or its shapes merged into one
	 * static mesh (WebGL1: a BatchedMesh reads integer textures).
	 */
	Batches?: "Batched" | "Merged";
}

/** A pose: position, then rotation as a quaternion. */
export type CsPose = readonly [
	number, number, number,
	number, number, number, number,
];

/**
 * The scene CSRender draws: the engine's entities by id, a camera, the light
 * the Babylon renderer has (a sky light and a sun) and more (`Lights`: lights
 * by id, the sun's shadows; `SetEnvironment`). Right-handed. Basis selects
 * Blender (+Z up, +Y forward) or the legacy (+Y up, -Z forward) world.
 * Mesh-local geometry remains in its authored frame. Flat in, nothing of three.js
 * out: the engine gives ids, shapes and numbers.
 */
export class CsScene {
	public readonly Scene = new Scene();

	public readonly Camera = new PerspectiveCamera( 60, 1, 0.05, 500 );

	/** Physical canvas pixels available during frame preparation. */
	public ViewportHeight = 0;

	public readonly Lights: CsLights;

	/**
	 * Instance pools live here. WebGPU records the group as one render
	 * bundle and keeps it while nothing in it changed. WebGL draws the
	 * children one by one.
	 */
	public readonly StaticBundle = new BundleGroup();

	/** Every pooled primitive, packed for one multi-draw per pipeline. */
	public readonly Arena = new MeshArena();

	/** This frame's multi-draw of {@link CsScene.Arena}. */
	public readonly Commands = new MultiDrawList();

	/**
	 * What shades every entity's material besides its own look (the SDF
	 * world's occlusion): given each material once, the ones there and every
	 * new one, until taken away.
	 */
	private readonly _shadings: CsShading[] = [];

	/** The materials shaded, by which shadings. */
	private readonly _shaded = new Map<Material, Set<CsShading>>();

	/** Run by the renderer before each frame (what goes to the GPU once). */
	public readonly BeforeRender: ( () => void )[] = [];

	/**
	 * Passes drawn before every frame, after BeforeRender, into targets of
	 * their own (the SDF world's cone march): what the frame then reads.
	 */
	public readonly Passes: ( ( draw: CsPassDraw ) => void )[] = [];

	/** The entities: a mesh, or a model's copy, instances, a batch, a LOD. */
	private readonly _entities = new Map<number, Object3D>();

	/** What an entity made of its own (disposed with it). */
	private readonly _owned = new Map<
		number,
		( BufferGeometry | Material | BatchedMesh )[]
	>();

	/** A model's animations and their mixer. */
	private readonly _animations = new Map<
		number,
		{ Mixer: AnimationMixer; Clips: readonly AnimationClip[]; }
	>();

	/** The entities whose own material is still compiling. */
	private readonly _pending = new Set<number>();

	/** A new mesh's material while its own compiles: plain grey, unlit. */
	public readonly Fallback = CsScene.Unlit( {
		color: new Color( 0x808080 ),
	} );

	/** The entities' own materials (drawn with the fallback until compiled). */
	private readonly _materials = new Map<number, NodeMaterial>();

	public constructor( private readonly _options: CsSceneOptions = {} ) {
		this.Lights = new CsLights( this.Scene, this.Camera, _options.Basis );
		this.Scene.add( this.StaticBundle );
		this.SetClearColor( 0.08, 0.1, 0.14 );
		this.SetProbeLighting( _options.ProbeLighting );
		if ( _options.Basis === "blender" ) {
			this.Camera.up.set( 0, 0, 1 );
			this.Camera.position.set( 0, -13, 8 );
			this.Camera.lookAt( 0, 0, 1 );
		} else {
			this.Camera.position.set( 0, 8, 13 );
			this.Camera.lookAt( 0, 1, 0 );
		}
	}

	/** The environment asked for (the renderer makes its light). */
	public get Environment(): CsEnvironment {
		return this._environment;
	}

	private _environment: CsEnvironment = null;

	/** Image-based light for Standard and Physical surfaces; null: none. */
	public SetEnvironment( environment: CsEnvironment, intensity = 1 ): void {
		this._environment = environment;
		this.Scene.environmentIntensity = intensity;
	}

	public get Count(): number {
		return this._entities.size;
	}

	/**
	 * Every shown mesh of the scene as a sphere standing for it (its box's
	 * centre, the mean of its half sizes: a ball's own, a cube's inscribed),
	 * instances one by one - what presses the SDF world's grass. Not what is
	 * marked `userData.cseBody === false` (the SDF world's own meshes).
	 */
	public ForEachSphere(
		visit: ( x: number, y: number, z: number, radius: number ) => void,
	): void {
		const centre = new Vector3();
		const size = new Vector3();
		const matrix = new Matrix4();
		const at = new Vector3();

		this.Scene.traverseVisible( ( object ) => {
			const mesh = object as Mesh;

			if ( !mesh.isMesh || mesh.userData["cseBody"] === false ) {
				return;
			}
			if ( !mesh.geometry.boundingBox ) {
				mesh.geometry.computeBoundingBox();
			}
			mesh.geometry.boundingBox!.getCenter( centre );
			mesh.geometry.boundingBox!.getSize( size );
			const radius = ( size.x + size.y + size.z ) / 6;
			const instances = mesh as unknown as InstancedMesh;

			if ( instances.isInstancedMesh
				&& mesh.matrixWorld.equals( Identity ) ) {
				// a pool where the world is: the instances' matrices as they
				// are (scale: the first column's length, the centre unrotated -
				// a sphere's is its origin)
				const data = instances.instanceMatrix.array;

				for ( let i = 0; i < instances.count; i++ ) {
					const e = i * 16;
					const scale = Math.hypot(
						data[e]!,
						data[e + 1]!,
						data[e + 2]!,
					);

					if ( scale > 0 ) {
						visit(
							data[e + 12]! + centre.x * scale,
							data[e + 13]! + centre.y * scale,
							data[e + 14]! + centre.z * scale,
							radius * scale,
						);
					}
				}
				return;
			}
			const count = instances.isInstancedMesh ? instances.count : 1;

			for ( let i = 0; i < count; i++ ) {
				if ( instances.isInstancedMesh ) {
					instances.getMatrixAt( i, matrix )
						.premultiply( mesh.matrixWorld );
				} else {
					matrix.copy( mesh.matrixWorld );
				}
				const scale = matrix.getMaxScaleOnAxis();

				if ( scale > 0 ) {
					at.copy( centre ).applyMatrix4( matrix );
					visit( at.x, at.y, at.z, radius * scale );
				}
			}
		} );
	}

	/** A shading for every entity's material, the ones there and to come. */
	public AddShading( shading: CsShading ): void {
		this._shadings.push( shading );
		for ( const material of this._shaded.keys() ) {
			this.ShadeInternal( material, shading );
		}
		// the entities' materials changed: drawn with the fallback again till
		// they have compiled (made at their next draw, they stopped the
		// frames for seconds as an SDF world came)
		const compile = this._options.Compile;

		for ( const [ id, material ] of compile ? this._materials : [] ) {
			const mesh = this._entities.get( id );

			if ( mesh instanceof Mesh && mesh.material === material ) {
				this.CompileForInternal( id, mesh, material, compile! );
			}
		}
	}

	private _probeShading?: CsShading;

	/** Replaces the scene's probe field. The caller owns both atlases. */
	public SetProbeLighting( probes: CsSceneOptions["ProbeLighting"] ): void {
		if ( this._probeShading ) {
			this.RemoveShading( this._probeShading );
			delete this._probeShading;
		}
		if ( !probes ) {
			return;
		}
		const previous = new WeakMap<ThreeNodeMaterial, ThreeNodeMaterial["contextNode"]>();
		const shading: CsShading = {
			Apply( material ) {
				if ( material instanceof ThreeNodeMaterial && material.lights ) {
					previous.set( material, material.contextNode );
					BindProbeField( material, probes.atlas, probes.field );
				}
			},
			Remove( material ) {
				if ( material instanceof ThreeNodeMaterial && previous.has( material ) ) {
					material.contextNode = previous.get( material ) ?? null;
					previous.delete( material );
				}
			},
		};
		this._probeShading = shading;
		this.AddShading( shading );
	}

	/** Takes a shading off every material it shades. */
	public RemoveShading( shading: CsShading ): void {
		const index = this._shadings.indexOf( shading );

		if ( index < 0 ) {
			return;
		}
		this._shadings.splice( index, 1 );
		// (every material known has every shading)
		for ( const [ material, shadings ] of this._shaded ) {
			shadings.delete( shading );
			shading.Remove( material );
			material.needsUpdate = true;
		}
	}

	/**
	 * A material an entity draws with, shaded by the scene's shadings (once
	 * each); those of the scene's own pools too.
	 */
	public Shaded<T extends Material>( material: T ): T {
		if ( !this._shaded.has( material ) ) {
			this._shaded.set( material, new Set() );
		}
		for ( const shading of this._shadings ) {
			this.ShadeInternal( material, shading );
		}
		return material;
	}

	private ShadeInternal( material: Material, shading: CsShading ): void {
		const shadings = this._shaded.get( material )!;

		if ( !shadings.has( shading ) ) {
			shadings.add( shading );
			shading.Apply( material );
			material.needsUpdate = true;
		}
	}

	/** Stop retaining a caller-owned material that is being discarded. */
	public ForgetMaterial( material: Material ): void {
		const shadings = this._shaded.get( material );

		if ( shadings ) {
			for ( const shading of shadings ) {
				shading.Remove( material );
			}
			this._shaded.delete( material );
		}
	}

	public SetClearColor( r: number, g: number, b: number ): void {
		this.Scene.background = CsScene.SrgbInternal( [ r, g, b ] );
	}

	/** The screen's width over height. */
	public SetAspect( aspect: number ): void {
		this.Camera.aspect = aspect;
		this.Camera.updateProjectionMatrix();
		this.Lights.CameraChanged();
	}

	/** The camera's pose and vertical field of view (radians). */
	public PoseCamera( pose: CsPose, fov: number ): void {
		this.Camera.position.set( pose[0], pose[1], pose[2] );
		this.Camera.quaternion.set( pose[3], pose[4], pose[5], pose[6] );
		if ( this._options.Basis === "blender" ) {
			this.Camera.quaternion.multiply( BlenderCameraFrame );
		}
		this.Camera.fov = fov * 180 / Math.PI;
		this.Camera.updateProjectionMatrix();
		this.Lights.CameraChanged();
	}

	/** An entity's mesh (one already there is replaced). */
	public Spawn(
		id: number,
		shape: CsShape,
		pose: CsPose,
		color: Tuple3 = [ 0.8, 0.8, 0.8 ],
		shading: CsMaterial = "Lambert",
		surface: CsSurface = {},
		onMaterial?: ( material: NodeMaterial ) => void,
	): void {
		this.Remove( id );
		const geometry = CsScene.GeometryInternal( shape );
		const material = this.Shaded(
			CsScene.MaterialInternal( shading, CsScene.SrgbInternal( color ) ),
		);
		const compile = this._options.Compile;
		const mesh = new Mesh( geometry, compile ? this.Fallback : material );

		// (drawn into shadow maps only when the sun casts shadows)
		mesh.castShadow = mesh.receiveShadow = shading !== "Basic";
		CsScene.SurfaceInternal( material, surface );

		this.AddInternal( id, mesh, [ ...CsScene.OwnedInternal( shape, geometry ), material ] );
		this._materials.set( id, material );
		onMaterial?.( material );
		this.SetPose( id, pose );
		if ( compile ) {
			this.CompileForInternal( id, mesh, material, compile );
		}
	}

	/**
	 * An entity's material compiled on a mesh of its own (the entity keeps
	 * being drawn, with the fallback), one at a time: three.js's
	 * compileAsync can't run two at once. A compile that fails gives the
	 * material anyway - it compiles when first drawn, as without this.
	 */
	private CompileForInternal(
		id: number,
		mesh: Mesh,
		material: NodeMaterial,
		compile: ( mesh: Mesh ) => Promise<unknown>,
	): void {
		const Own = (): void => {
			if ( this._entities.get( id ) === mesh ) {
				mesh.material = material;
				this._pending.delete( id );
			}
		};

		mesh.material = this.Fallback;
		this._pending.add( id );
		this._compiling = this._compiling
			.then( () => compile( new Mesh( mesh.geometry, material ) ) )
			.then( Own, Own );
	}

	/** The compiles in turn: the last one queued. */
	private _compiling: Promise<void> = Promise.resolve();

	/** Resolves once every material queued so far has compiled. */
	public get Compiled(): Promise<void> {
		return this._compiling;
	}

	/** Whether an entity is drawn with its own material (not the fallback). */
	public Ready( id: number ): boolean {
		return !this._pending.has( id );
	}

	/**
	 * A loaded model's copy as an entity (its skeleton and morph targets of
	 * its own), at a scale.
	 */
	public SpawnModel(
		id: number,
		model: CsModel,
		pose: CsPose,
		scale: number | [number, number, number] = 1,
	): void {
		this.Remove( id );
		const root = clone( model.Root );

		if ( typeof scale === "number" ) {
			root.scale.setScalar( scale );
		} else {
			root.scale.set( ...scale );
		}
		root.traverse( ( child ) => {
			child.castShadow = child.receiveShadow = ( child as Mesh ).isMesh
				=== true;
			Materials( child )
				.forEach( ( material ) => this.Shaded( material ) );
		} );
		this.AddInternal( id, root, [] );
		this._animations.set(
			id,
			{ Mixer: new AnimationMixer( root ), Clips: model.Animations },
		);
		this.SetPose( id, pose );
	}

	/** A model entity's animation, at a time in it (seconds). */
	public Animate( id: number, clip: string, time: number, loop = true ): void {
		const animation = this._animations.get( id );
		const found = animation?.Clips.find( ( c ) => c.name === clip );

		if ( !animation || !found ) {
			return;
		}
		animation.Mixer.stopAllAction();
		const action = animation.Mixer.clipAction( found );

		action.reset();
		action.setLoop( loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1 );
		action.clampWhenFinished = !loop;
		action.play();
		animation.Mixer.setTime( time );
	}

	/** A morph target's weight (0 to 1) on an entity's meshes that have it. */
	public SetMorph( id: number, name: string, weight: number ): void {
		this._entities.get( id )?.traverse( ( child ) => {
			const mesh = child as Mesh;
			const index = mesh.morphTargetDictionary?.[name];

			if ( index !== undefined ) {
				mesh.morphTargetInfluences![index] = weight;
			}
		} );
	}

	/** An entity's colour map (a KTX2 one, say); null: none. */
	public SetTexture( id: number, texture: Texture | null ): void {
		const material = this._materials.get( id );

		if ( material ) {
			material.map = texture;
			material.needsUpdate = true;
		}
	}

	/** Many of one shape and colour, one draw (instancing). */
	public SpawnInstances(
		id: number,
		shape: CsShape,
		poses: readonly CsPose[],
		color: Tuple3 = [ 0.8, 0.8, 0.8 ],
		shading: CsMaterial = "Lambert",
	): void {
		this.Remove( id );
		const geometry = CsScene.GeometryInternal( shape );
		const material = this.Shaded(
			CsScene.MaterialInternal( shading, CsScene.SrgbInternal( color ) ),
		);
		const instances = new InstancedMesh( geometry, material, poses.length );

		poses.forEach(
			( pose, i ) => instances.setMatrixAt( i, CsScene.MatrixInternal( pose ) ),
		);
		instances.castShadow = instances.receiveShadow = shading !== "Basic";
		this.AddInternal(
			id,
			instances,
			[ ...CsScene.OwnedInternal( shape, geometry ), material ],
		);
		this._materials.set( id, material );
	}

	/**
	 * Shapes of any kind and colour in one material, one batch (BatchedMesh).
	 */
	public SpawnBatch(
		id: number,
		items: readonly CsBatchItem[],
		shading: CsMaterial = "Lambert",
	): void {
		this.Remove( id );
		const material = this.Shaded(
			CsScene.MaterialInternal( shading, new Color( 1, 1, 1 ) ),
		);

		if ( this._options.Batches === "Merged" ) {
			this.MergedInternal( id, items, material, shading );
			return;
		}
		const geometries = items.map(
			( item ) => CsScene.GeometryInternal( item.Shape ),
		);
		const vertices = geometries.reduce(
			( n, g ) => n + g.getAttribute( "position" ).count,
			0,
		);
		const indices = geometries.reduce(
			( n, g ) => n + ( g.getIndex()?.count ?? 0 ),
			0,
		);
		const batch = new BatchedMesh(
			items.length,
			vertices,
			indices,
			material,
		);

		items.forEach( ( item, i ) => {
			const instance = batch.addInstance(
				batch.addGeometry( geometries[i]! ),
			);

			batch.setMatrixAt( instance, CsScene.MatrixInternal( item.Pose ) );
			batch.setColorAt( instance, CsScene.SrgbInternal( item.Color ) );
		} );
		batch.castShadow = batch.receiveShadow = shading !== "Basic";
		// (the batch keeps its own copy of the geometries)
		geometries.forEach(
			( g, i ) => CsScene.OwnedInternal( items[i]!.Shape, g )
				.forEach( ( own ) => own.dispose() ),
		);
		this.AddInternal( id, batch, [ material, batch ] );
		this._materials.set( id, material );
	}

	/** A batch as one mesh: its shapes placed, coloured by vertex, merged. */
	private MergedInternal(
		id: number,
		items: readonly CsBatchItem[],
		material: NodeMaterial,
		shading: CsMaterial,
	): void {
		const parts = items.map( ( item ) => {
			const shaped = CsScene.GeometryInternal( item.Shape );
			// (all without an index: merged, they must all be alike)
			const part = shaped.index ? shaped.toNonIndexed() : shaped.clone();
			const { r, g, b } = CsScene.SrgbInternal( item.Color );
			const count = part.getAttribute( "position" ).count;

			CsScene.OwnedInternal( item.Shape, shaped )
				.forEach( ( own ) => own.dispose() );
			part.applyMatrix4( CsScene.MatrixInternal( item.Pose ) );
			part.setAttribute(
				"color",
				new Float32BufferAttribute(
					Array.from( { length: count }, () => [ r, g, b ] ).flat(),
					3,
				),
			);
			for ( const name of Object.keys( part.attributes ) ) {
				if ( name !== "position"
					&& name !== "normal"
					&& name !== "color" ) {
					part.deleteAttribute( name );
				}
			}
			return part;
		} );
		const geometry = mergeGeometries( parts )!;
		const mesh = new Mesh( geometry, material );

		parts.forEach( ( part ) => part.dispose() );
		material.vertexColors = true;
		mesh.castShadow = mesh.receiveShadow = shading !== "Basic";
		this.AddInternal( id, mesh, [ geometry, material ] );
		this._materials.set( id, material );
	}

	/** Levels of detail: the nearest first, each drawn from its distance on. */
	public SpawnLod(
		id: number,
		levels: readonly CsLodLevel[],
		pose: CsPose,
		shading: CsMaterial = "Lambert",
	): void {
		this.Remove( id );
		const lod = new LOD();
		const owned: ( BufferGeometry | Material )[] = [];

		for ( const level of levels ) {
			const geometry = CsScene.GeometryInternal( level.Shape );
			const material = this.Shaded( CsScene.MaterialInternal(
				shading,
				CsScene.SrgbInternal( level.Color ?? [ 0.8, 0.8, 0.8 ] ),
			) );
			const mesh = new Mesh( geometry, material );

			mesh.castShadow = mesh.receiveShadow = shading !== "Basic";
			lod.addLevel( mesh, level.Distance );
			owned.push( ...CsScene.OwnedInternal( level.Shape, geometry ), material );
		}
		this.AddInternal( id, lod, owned );
		this.SetPose( id, pose );
	}

	public Has( id: number ): boolean {
		return this._entities.has( id );
	}

	/** Conservative entity-local bounds of the current deformed geometry. */
	public LocalBounds( id: number ): { Center: Tuple3; Size: Tuple3; } | null {
		const root = this._entities.get( id );

		if ( !root ) {
			return null;
		}
		root.updateMatrixWorld( true );
		root.traverse( ( node ) => {
			if ( ( node as SkinnedMesh ).isSkinnedMesh ) {
				( node as SkinnedMesh ).skeleton.update();
			}
		} );
		const box = new Box3().setFromObject( root, true );

		if ( box.isEmpty() ) {
			return null;
		}
		box.applyMatrix4( root.matrixWorld.clone().invert() );
		const center = box.getCenter( new Vector3() ),
			size = box.getSize( new Vector3() );

		if ( ![ ...center, ...size ].every( Number.isFinite ) ) {
			return null;
		}
		return { Center: center.toArray(), Size: size.toArray() };
	}

	/**
	 * The pose at `at` of `pose` ([x, y, z, qx, qy, qz, qw]: read in place).
	 */
	public SetPose(
		id: number,
		pose: CsPose | ArrayLike<number>,
		at = 0,
	): void {
		const mesh = this._entities.get( id );

		mesh?.position.set( pose[at]!, pose[at + 1]!, pose[at + 2]! );
		mesh?.quaternion.set(
			pose[at + 3]!, pose[at + 4]!, pose[at + 5]!, pose[at + 6]!,
		);
	}

	public SetModelScale( id: number, scale: Tuple3 ): void {
		this._entities.get( id )?.scale.set( ...scale );
	}

	public SetVisible( id: number, visible: boolean ): void {
		const mesh = this._entities.get( id );

		if ( mesh ) {
			mesh.visible = visible;
		}
	}

	public SetColor( id: number, color: Tuple3 ): void {
		this._materials.get( id )?.color.setRGB( ...color, SRGBColorSpace );
	}

	/** An entity's physically based numbers (Standard and Physical). */
	public SetSurface( id: number, surface: CsSurface ): void {
		const material = this._materials.get( id );

		if ( material ) {
			CsScene.SurfaceInternal( material, surface );
		}
	}

	public Remove( id: number ): void {
		const entity = this._entities.get( id );

		if ( !entity ) {
			return;
		}
		this.Scene.remove( entity );
		// the renderer's per-object state (uniform buffers, bind groups) goes
		// only on each object's own dispose event: shared materials and
		// geometries outlive the entity, so disposing them would not free it
		entity.traverse( ( object ) => {
			if ( object instanceof InstancedMesh ) {
				// Its matrix/colour attributes are not geometry attributes.
				object.dispose();
			} else {
				object.dispatchEvent( { type: "dispose" } );
			}
		} );
		for ( const own of this._owned.get( id )! ) {
			own.dispose();
			this._shaded.delete( own as Material );
		}
		this._animations.get( id )?.Mixer.stopAllAction();
		this._entities.delete( id );
		this._owned.delete( id );
		this._materials.delete( id );
		this._animations.delete( id );
		this._pending.delete( id );
	}

	private AddInternal(
		id: number,
		entity: Object3D,
		owned: ( BufferGeometry | Material | BatchedMesh )[],
	): void {
		this._entities.set( id, entity );
		this._owned.set( id, owned );
		this.Scene.add( entity );
	}

	/** A shape's geometry if it is the entity's own (not one given). */
	private static OwnedInternal(
		shape: CsShape,
		geometry: BufferGeometry,
	): BufferGeometry[] {
		return shape.Kind === "Geometry" ? [] : [ geometry ];
	}

	private static MatrixInternal( pose: CsPose ): Matrix4 {
		return new Matrix4().compose(
			new Vector3( pose[0], pose[1], pose[2] ),
			new Quaternion( pose[3], pose[4], pose[5], pose[6] ),
			new Vector3( 1, 1, 1 ),
		);
	}

	/** The entities (the lights stay: `Lights.Clear` removes those). */
	public Clear(): void {
		for ( const id of [ ...this._entities.keys() ] ) {
			this.Remove( id );
		}
	}

	/**
	 * A colour as the engine gives it: sRGB (as Babylon.js takes it), turned
	 * into three.js's linear working space - else it would come out washed
	 * out.
	 */
	private static SrgbInternal( [ r, g, b ]: Tuple3 ): Color {
		return new Color().setRGB( r, g, b, SRGBColorSpace );
	}

	/**
	 * A colour as it is, whatever lights there are (three.js's node Basic
	 * material takes the scene's ambient and hemisphere lights; this doesn't).
	 */
	public static Unlit(
		parameters: { color: Color; },
	): MeshBasicNodeMaterial {
		const material = new MeshBasicNodeMaterial( parameters );

		material.lights = false;
		return material;
	}

	private static MaterialInternal( kind: CsMaterial, color: Color ): NodeMaterial {
		switch ( kind ) {
			case "Basic":
				return CsScene.Unlit( { color } );
			case "Lambert":
				return new MeshLambertNodeMaterial( { color } );
			case "Standard":
				return new MeshStandardNodeMaterial( { color, roughness: 1 } );
			case "Physical":
				return new MeshPhysicalNodeMaterial( { color, roughness: 1 } );
		}
	}

	/** The numbers a material has (the others are left as they are). */
	private static SurfaceInternal( material: NodeMaterial, surface: CsSurface ): void {
		const pbr = material as MeshPhysicalNodeMaterial;

		if ( surface.DoubleSided !== undefined ) {
			material.side = surface.DoubleSided ? DoubleSide : FrontSide;
		}
		if ( surface.Wireframe !== undefined ) {
			material.wireframe = surface.Wireframe;
		}
		if ( !( material instanceof MeshStandardNodeMaterial ) ) {
			return;
		}
		pbr.roughness = surface.Roughness ?? pbr.roughness;
		pbr.metalness = surface.Metalness ?? pbr.metalness;
		if ( surface.Emissive ) {
			pbr.emissive = CsScene.SrgbInternal( surface.Emissive );
		}
		pbr.emissiveIntensity = surface.EmissiveIntensity
			?? pbr.emissiveIntensity;
		if ( material instanceof MeshPhysicalNodeMaterial ) {
			pbr.clearcoat = surface.Clearcoat ?? pbr.clearcoat;
			pbr.clearcoatRoughness = surface.ClearcoatRoughness
				?? pbr.clearcoatRoughness;
		}
	}

	/** A shape's geometry (the caller's to dispose, but a given one's). */
	public static Shaped( shape: CsShape ): BufferGeometry {
		return CsScene.GeometryInternal( shape );
	}

	/** A lit material of a colour (white: instances colour it). */
	public static Lit( color: Tuple3 = [ 1, 1, 1 ] ): MeshLambertNodeMaterial {
		return new MeshLambertNodeMaterial( { color: CsScene.SrgbInternal( color ) } );
	}

	/**
	 * A sphere's segments around by its size: a small ball needs far fewer
	 * triangles than a big one to look round (24 at 2 m and above, 8 at the
	 * least) - as the Babylon renderer has it.
	 */
	public static SphereSegments( diameter: number ): number {
		return Math.max( 8, Math.min( 24, Math.round( 2 + diameter * 10 ) ) );
	}

	private static GeometryInternal( shape: CsShape ): BufferGeometry {
		switch ( shape.Kind ) {
			case "Geometry":
				return shape.Geometry;
			case "Triangles": {
				// never shared: per-vertex normals are the faces'
				const geometry = new BufferGeometry();

				geometry.setAttribute(
					"position",
					new Float32BufferAttribute( shape.Vertices, 3 ),
				);
				geometry.computeVertexNormals();
				if ( shape.LightmapUvs !== undefined ) {
					geometry.setAttribute(
						"uv1", new Float32BufferAttribute( shape.LightmapUvs, 2 ),
					);
				}
				return geometry;
			}
			case "Box":
				return new BoxGeometry( ...shape.Size );
			case "Sphere": {
				const around = CsScene.SphereSegments( shape.Diameter );

				return new SphereGeometry(
					shape.Diameter / 2,
					around,
					Math.max( 6, Math.round( around * 2 / 3 ) ),
				);
			}
			case "Capsule":
				return new CapsuleGeometry(
					shape.Radius,
					Math.max( 0, shape.Height - 2 * shape.Radius ),
					8,
					16,
				);
			case "Cylinder":
				return new CylinderGeometry(
					shape.Diameter / 2,
					shape.Diameter / 2,
					shape.Height,
					24,
				);
		}
	}
}
