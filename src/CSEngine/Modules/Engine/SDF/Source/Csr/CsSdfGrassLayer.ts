// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/* eslint-disable @cse/max-len -- shader code: long expressions read best whole */
import {
	BufferAttribute,
	BufferGeometry,
	ClampToEdgeWrapping,
	Color,
	DataTexture,
	DoubleSide,
	InstancedBufferAttribute,
	InstancedMesh,
	LinearFilter,
	MeshLambertNodeMaterial,
	RGBAFormat,
	SRGBColorSpace,
	Sphere,
	Vector3,
	type Camera,
	type Object3D,
} from "three/webgpu";
import * as Tsl from "three/tsl";
import { GrassField } from "../Splats/GrassField";
import type { SdfGrassOptions } from "../Splats/GrassField";
import type { SdfVolumeData } from "../Engine/SdfVolumeData";
import type { Rgb } from "./CsSdfMeshLayer";
import { AllEdits, type SdfNodes } from "./SdfTsl";

/* eslint-disable @typescript-eslint/no-explicit-any -- TSL: typed loosely */
type N = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const {
	Fn, attribute, cameraViewMatrix, cos, cross, dot, faceDirection, float, length, max, min, mix, normalize, positionGeometry, sin,
	smoothstep, texture, uniform, varying, vec2, vec3, vec4,
} = Tsl as unknown as Record<string, N>;

/** The flattening map is uploaded at most this many times a second. */
const UploadHz = 60;

/** Metres along a side of a tile of grass (one draw, culled and thinned alone). */
const TileSize = 8;

/** The least share of a tile's blades drawn, however far. */
const LodFloor = 1 / 6;

/**
 * Splat grass (GrassField) on CSRender: one instance per blade, a blade a
 * strip of three segments bent along an arc - by the flattening map (what
 * the scene's meshes press, recovering over time) and the wind - cut away by
 * dynamic edits that take the ground, lit by the scene's lights and in the
 * sun's shadows. The roots fade into the ground's colour where the grass's
 * mask has the ground's layer. The blades go in tiles of TileSize metres,
 * each a draw of its own: one out of view isn't drawn, one far away draws
 * only a share of its blades (in a random order: any first part of them is
 * spread over the tile).
 */
export class CsSdfGrassLayer {
	public readonly Field: GrassField;

	/** The tiles drawn: instances of the blade. */
	public readonly Tiles: InstancedMesh[] = [];

	public readonly Material: MeshLambertNodeMaterial;

	public readonly Texture: DataTexture;

	private readonly _blade = BladeGeometry();

	private readonly _time = uniform( 0 );
	private readonly _blender = uniform( 0 );

	private _sinceUpload = Infinity;

	private _style: number[] = [];

	/** Exact sorted blade records for the currently retained tiles. */
	private _tiles = new Map<number, {
		Mesh: InstancedMesh; Blades: Float32Array;
	}>();

	public constructor(
		private readonly _scene: Object3D,
		nodes: SdfNodes,
		options: SdfGrassOptions,
		private readonly _palette: readonly Rgb[],
	) {
		const field = new GrassField( options );
		const n = field.Texels;

		this.Field = field;
		this.Texture = new DataTexture( new Uint8Array( n * n * 4 ), n, n, RGBAFormat );
		this.Texture.wrapS = this.Texture.wrapT = ClampToEdgeWrapping;
		this.Texture.magFilter = this.Texture.minFilter = LinearFilter;
		field.Encode( this.Texture.image.data as Uint8Array );
		this.Texture.needsUpdate = true;
		this.Material = this.MakeMaterialInternal( nodes );
	}

	/** Blades grown (drawn, in view and near enough, or not). */
	public get Count(): number {
		return this.Field.Count;
	}

	/** Blades the tiles draw now (after the LOD). */
	public get Drawn(): number {
		return this.Tiles.reduce( ( sum, tile ) => sum + tile.count, 0 );
	}

	/** Grows the grass over a volume (again when it changed). */
	public Scatter( volume: SdfVolumeData ): void {
		const blender = volume.Basis === "blender";
		const changedBasis = this._blender.value !== Number( blender );
		this._blender.value = Number( blender );
		if ( changedBasis ) {
			this.DropTilesInternal();
		}
		const field = this.Field;
		const count = field.Scatter( volume );
		const style = [ ...field.RootColor,
			...this._palette.flatMap( ( color ) => [ color.r, color.g, color.b ] ) ];
		const sameStyle = style.length === this._style.length
			&& style.every( ( value, index ) => value === this._style[index] );

		this._style = style;
		const blades = field.Blades;
		const [ x0, z0 ] = field.Bounds;
		// the blades of each tile, in a random order (their phase is random)
		const tiles = new Map<number, number[]>();

		for ( let b = 0; b < count; b++ ) {
			const at = b * GrassField.Stride;
			const horizontal = blades[at + ( blender ? 1 : 2 )]!;
			const key = Math.floor( ( blades[at]! - x0 ) / TileSize ) + Math.floor( ( horizontal - z0 ) / TileSize ) * 65536;
			const list = tiles.get( key ) ?? [];

			list.push( b );
			tiles.set( key, list );
		}
		const next = new Map<number, {
			Mesh: InstancedMesh; Blades: Float32Array;
		}>();

		this.Tiles.length = 0;
		for ( const [ key, list ] of tiles ) {
			list.sort( ( a, b ) => blades[a * GrassField.Stride + 5]! - blades[b * GrassField.Stride + 5]! );
			const old = this._tiles.get( key );

			if ( old && sameStyle && SameBlades( old.Blades, blades, list ) ) {
				this.Tiles.push( old.Mesh );
				next.set( key, old );
			} else {
				const snapshot = new Float32Array( list.length * GrassField.Stride );

				for ( let i = 0; i < list.length; i++ ) {
					const from = list[i]! * GrassField.Stride;

					snapshot.set(
						blades.subarray( from, from + GrassField.Stride ),
						i * GrassField.Stride,
					);
				}
				next.set( key, { Mesh: this.AddTileInternal( list ), Blades: snapshot } );
				if ( old ) {
					this.DropTileInternal( old.Mesh );
				}
			}
			this._tiles.delete( key );
		}
		for ( const old of this._tiles.values() ) {
			this.DropTileInternal( old.Mesh );
		}
		this._tiles = next;
	}

	/**
	 * Before every frame: each tile's share of blades by its distance to the
	 * camera, what the meshes press (spheres standing for them), the grass
	 * standing up again, the map uploaded (at most UploadHz).
	 */
	public Update(
		dt: number,
		camera: Camera,
		spheres: ( visit: ( x: number, y: number, z: number, radius: number ) => void ) => void,
	): void {
		const field = this.Field;

		this._time.value += dt;
		this.ThinInternal( camera );
		field.Recover( dt );
		spheres( ( x, y, z, radius ) => field.Press( x, y, z, radius ) );
		this._sinceUpload += dt;
		if ( this._sinceUpload >= 1 / UploadHz ) {
			this._sinceUpload = 0;
			field.Encode( this.Texture.image.data as Uint8Array );
			this.Texture.needsUpdate = true;
		}
	}

	public Dispose(): void {
		this.DropTilesInternal();
		this._blade.dispose();
		this.Material.dispose();
		this.Texture.dispose();
	}

	/** A tile of blades (their indices): a draw with its own bounds. */
	private AddTileInternal( list: readonly number[] ): InstancedMesh {
		const field = this.Field;
		const blades = field.Blades;
		const count = list.length;
		// root x, y, z, height; side x, z (the width across); root colour, phase
		const roots = new Float32Array( count * 4 );
		const sides = new Float32Array( count * 2 );
		const colors = new Float32Array( count * 4 );
		const color = new Color();
		const min = new Vector3( Infinity, Infinity, Infinity );
		const max = new Vector3( -Infinity, -Infinity, -Infinity );

		list.forEach( ( b, i ) => {
			const at = b * GrassField.Stride;
			const yaw = blades[at + 3]!;
			const scale = blades[at + 4]!;
			const width = field.Width * scale;
			// the root's colour: the ground's where the grass merges with it
			const merges = blades[at + 9]! > 0.5;
			const a = this._palette[blades[at + 6]! % this._palette.length]!;
			const g = this._palette[blades[at + 7]! % this._palette.length]!;
			const t = blades[at + 8]!;
			const [ r0, g0, b0 ] = field.RootColor;

			roots.set( [ blades[at]!, blades[at + 1]!, blades[at + 2]!, field.Height * scale ], i * 4 );
			sides.set( [ Math.cos( yaw ) * width, -Math.sin( yaw ) * width ], i * 2 );
			color.setRGB(
				merges ? a.r + ( g.r - a.r ) * t : r0,
				merges ? a.g + ( g.g - a.g ) * t : g0,
				merges ? a.b + ( g.b - a.b ) * t : b0,
				SRGBColorSpace,
			);
			colors.set( [ color.r, color.g, color.b, blades[at + 5]! ], i * 4 );
			min.min( new Vector3( blades[at]!, blades[at + 1]!, blades[at + 2]! ) );
			max.max( new Vector3( blades[at]!, blades[at + 1]!, blades[at + 2]! ) );
		} );
		// a geometry of its own: its instanced attributes are the tile's
		const geometry = this._blade.clone();
		// a blade bends and sways up to its height around its root
		const reach = field.Height * 1.5;

		geometry.setAttribute( "grassRoot", new InstancedBufferAttribute( roots, 4 ) );
		geometry.setAttribute( "grassSide", new InstancedBufferAttribute( sides, 2 ) );
		geometry.setAttribute( "grassColor", new InstancedBufferAttribute( colors, 4 ) );
		geometry.boundingSphere = new Sphere().setFromPoints( [ min.subScalar( reach ), max.addScalar( reach ) ] );
		const tile = new InstancedMesh( geometry, this.Material, count );

		// its own bounds (the instances' matrices say nothing of where the blades are)
		tile.boundingSphere = geometry.boundingSphere;

		tile.receiveShadow = true;
		// not a body: it presses nothing, occludes nothing
		tile.userData["cseBody"] = false;
		this._scene.add( tile );
		this.Tiles.push( tile );
		return tile;
	}

	private DropTilesInternal(): void {
		for ( const tile of this.Tiles ) {
			this.DropTileInternal( tile );
		}
		this.Tiles.length = 0;
		this._tiles.clear();
	}

	private DropTileInternal( tile: InstancedMesh ): void {
		this._scene.remove( tile );
		tile.geometry.dispose();
		tile.dispose();
	}

	/** Each tile's share of blades by its distance to the camera. */
	private ThinInternal( camera: Camera ): void {
		const near = this.Field.LodDistance;

		for ( const tile of this.Tiles ) {
			const d = camera.position.distanceTo( tile.geometry.boundingSphere!.center );
			const share = d <= near ? 1 : Math.max( LodFloor, ( near / d ) ** 2 );

			tile.count = Math.ceil( ( tile.geometry.getAttribute( "grassRoot" ) as BufferAttribute ).count * share );
		}
	}

	/**
	 * The blades' material: the bend (the flattening map's push and the wind,
	 * an arc), cut where a dynamic edit took the ground; the colour from the
	 * root's to the tip's, the foot shaded by the blades around.
	 */
	private MakeMaterialInternal( nodes: SdfNodes ): MeshLambertNodeMaterial {
		const field = this.Field;
		const material = new MeshLambertNodeMaterial( { side: DoubleSide } );
		const rootAttribute = attribute( "grassRoot", "vec4" );
		// (in variables: swizzles of swizzles of an attribute trip up the
		// WGSL compiler of Chromium, Tint)
		const root = rootAttribute.xyz.toVar( "cseRoot" );
		const height = rootAttribute.w.toVar( "cseHeight" );
		const sideXZ = attribute( "grassSide", "vec2" );
		const blender = this._blender.greaterThan( 0.5 );
		const side = blender.select( vec3( sideXZ.x, sideXZ.y, 0 ), vec3( sideXZ.x, 0, sideXZ.y ) ).toVar( "cseSide" );
		const horizontal = blender.select( root.xy, root.xz ).toVar( "cseHorizontal" );
		const tint = attribute( "grassColor", "vec4" );
		const [ x0, z0, x1, z1 ] = field.Bounds;
		const area = vec4( x0, z0, 1 / ( x1 - x0 ), 1 / ( z1 - z0 ) );
		const wind = vec2( 0.8 * field.Wind, 0.6 * field.Wind );
		const h = positionGeometry.y;
		const bend = Fn( () => {
			const pressed = texture( this.Texture, horizontal.sub( area.xy ).mul( area.zw ) ).toVar();
			const push = pressed.rg.mul( 2 ).sub( 1 )
				.mul( pressed.b );
			const phase = tint.w.mul( 6.2831853 );
			// pressed grass doesn't sway
			const sway = wind.mul( float( 0.6 ).add( sin( this._time.mul( 1.7 ).add( phase )
				.add( dot( horizontal, vec2( 0.31, 0.23 ) ) ) ).mul( 0.4 ) ) ).mul( float( 1 ).sub( pressed.b ) );
			const lean = push.mul( 1.45 ).add( sway );
			const angle = min( length( lean ), 1.5 );
			const dir = angle.greaterThan( 1e-4 ).select( lean.div( max( length( lean ), 1e-6 ) ), vec2( 0, 1 ) );

			// a dynamic edit that took the ground away takes the blade too
			// SdfNodes still samples the legacy field while the blades draw in world axes.
			const fieldRoot = nodes.Basis === "blender" ? root
				: blender.select( vec3( root.x, root.z, root.y.negate() ), root );
			const keep = nodes.VertexDynamicDistance( fieldRoot, 0, AllEdits ).greaterThan( nodes.CarveThreshold )
				.select( 0, 1 );

			return vec4( dir, angle, keep );
		} )().toVar( "cseBlade" );
		const dir = bend.xy.toVar( "cseDirection" );
		const angle = bend.z;
		const a = angle.mul( h );
		const bent = angle.greaterThan( 1e-3 );
		const safe = max( angle, 1e-3 );
		// a blade bent evenly: an arc
		const lateral = bent.select( float( 1 ).sub( cos( a ) )
			.div( safe ), 0 );
		const up = bent.select( sin( a ).div( safe ), h );
		const bendDirection = blender.select( vec3( dir.x, dir.y, 0 ), vec3( dir.x, 0, dir.y ) );
		const vertical = blender.select( vec3( 0, 0, up ), vec3( 0, up, 0 ) );
		const offset = side.mul( positionGeometry.x ).add( bendDirection.mul( lateral )
			.add( vertical )
			.mul( height ) )
			.mul( bend.w );
		const tangent = blender.select(
			vec3( dir.x.mul( sin( a ) ), dir.y.mul( sin( a ) ), cos( a ) ),
			vec3( dir.x.mul( sin( a ) ), cos( a ), dir.y.mul( sin( a ) ) ),
		);
		const normal = varying( normalize( cross( normalize( side ), tangent ) ) );


		// (the instances' matrices are the identity: the blade is built in the world)
		material.positionNode = root.add( offset );
		// both sides lit: the back one's normal turned to the eye
		material.normalNode = normalize( cameraViewMatrix.mul( vec4( normal, 0 ) ).xyz ).mul( faceDirection );
		material.colorNode = mix( tint.xyz, vec3( ...new Color().setRGB( ...field.Color, SRGBColorSpace )
			.toArray() ), smoothstep( 0, 0.8, h ) )
			// the blades around shade a blade's foot
			.mul( mix( 0.45, 1, h ) );
		return material;
	}
}

/** Compare all fields, including materials: no collision-prone tile hash. */
function SameBlades(
	previous: Float32Array,
	blades: Float32Array,
	indices: readonly number[],
): boolean {
	const stride = GrassField.Stride;

	if ( previous.length !== indices.length * stride ) {
		return false;
	}
	for ( let i = 0; i < indices.length; i++ ) {
		const from = indices[i]! * stride;

		for ( let k = 0; k < stride; k++ ) {
			if ( previous[i * stride + k] !== blades[from + k] ) {
				return false;
			}
		}
	}
	return true;
}

/**
 * One blade: a strip of three segments narrowing to a tip, x across (-0.5
 * .. 0.5), y up (0 .. 1).
 */
function BladeGeometry(): BufferGeometry {
	const positions: number[] = [];
	const indices: number[] = [];

	for ( let s = 0; s < 3; s++ ) {
		const h = s / 3;
		const half = 0.5 * ( 1 - h * 0.8 );

		positions.push( -half, h, 0, half, h, 0 );
	}
	positions.push( 0, 1, 0 );
	for ( let s = 0; s < 2; s++ ) {
		const a = s * 2;

		indices.push( a, a + 1, a + 2, a + 1, a + 3, a + 2 );
	}
	indices.push( 4, 5, 6 );
	const geometry = new BufferGeometry();

	geometry.setAttribute( "position", new BufferAttribute( new Float32Array( positions ), 3 ) );
	geometry.setIndex( indices );
	return geometry;
}
