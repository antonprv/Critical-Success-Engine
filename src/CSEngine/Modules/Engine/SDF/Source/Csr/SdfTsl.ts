// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/* eslint-disable @cse/max-len -- shader code: long expressions read best whole */
import { BRICK_STORED } from "../Bricks/BrickCodec";
import type { SdfVolume } from "../Bricks/SdfVolume";
import type { FormulaBase } from "../Field/Formula/FormulaBase";
import type { Aabb } from "../Spatial/Aabb";
import { FormulaNodes } from "./FormulaTsl";
import {
	Data3DTexture,
	LinearFilter,
	NearestFilter,
	RedFormat,
	RGBAFormat,
	UnsignedByteType,
	Vector2,
	Vector3,
	Vector4,
} from "three/webgpu";
import * as Tsl from "three/tsl";
import { MAX_DYNAMIC_EDITS, ReorientDynamicPoses, SdfDynamicEdits } from "../Edits/SdfDynamicEdits";
import { RegionOf, ReorientVolume, type SdfVolumeData } from "../Engine/SdfVolumeData";

// The SDF world's shader functions in TSL, CSRender's one shading language
// (WGSL on WebGPU, GLSL on WebGL): the edit shapes and operations - the same
// formulas as Field/Shapes.ts and Field/Ops.ts, so the GPU and the CPU agree
// - the dynamic edits applied on top of a distance, the sampled volume and
// the occlusion it casts on meshes. One
// SdfNodes per scene: its uniforms and textures are what every material that
// uses them reads, updated once a frame. The pure functions are functions of
// the shaders (one copy each); what reads the uniforms is written into each
// shader where it is used (a function of TSL keeps the uniforms' names of the
// first material it was built for, and another material's differ).

/* eslint-disable @typescript-eslint/no-explicit-any -- TSL's nodes typed loosely here: proxies of every type, swizzles and all */
type N = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const {
	Break,
	Continue,
	Fn,
	If,
	Loop,
	abs,
	clamp,
	cross,
	dot,
	float,
	floor,
	int,
	length,
	log2,
	max,
	min,
	mix,
	mod,
	sqrt,
	texture3D,
	uniform,
	uniformArray,
	vec2,
	vec3,
	vec4,
} = Tsl as unknown as Record<string, N>;

/** Every dynamic edit, a bit each. */
export const AllEdits = 0xFFFF;

/** Spheres standing for meshes that darken the world (as the Babylon renderer). */
export const MaxOccluders = 16;

/** Floats of a packed dynamic edit: five vec4s (SdfDynamicEdits). */
const EditVec4s = 5;

/** A 3D texture of one texel: what the shaders read until a volume comes. */
function Placeholder( format: typeof RedFormat | typeof RGBAFormat ): Data3DTexture {
	const texture = new Data3DTexture( new Uint8Array( format === RedFormat ? [ 255 ] : [ 0, 0, 0, 0 ] ), 1, 1, 1 );

	texture.format = format;
	texture.type = UnsignedByteType;
	texture.needsUpdate = true;
	return texture;
}

/** Shapes (ESdfShape numbering): a shape's distance at x, its parameters p. */
export const Shape = Fn( ( [ shape, p, x ]: N[] ) => {
	const d = float( 0 ).toVar();

	If( shape.equal( 0 ), () => {
		d.assign( length( x ).sub( p.x ) );
	} ).ElseIf( shape.equal( 1 ).or( shape.equal( 2 ) ), () => {
		const r = shape.equal( 2 ).select( p.w, 0 );
		const q = abs( x ).sub( p.xyz )
			.add( r );

		d.assign( length( max( q, 0 ) ).add( min( max( q.x, max( q.y, q.z ) ), 0 ) )
			.sub( r ) );
	} )
		.ElseIf( shape.equal( 3 ), () => {
			const along = clamp( x.y, p.x.negate(), p.x );

			d.assign( length( vec3( x.x, x.y.sub( along ), x.z ) ).sub( p.y ) );
		} )
		.ElseIf( shape.equal( 4 ), () => {
			d.assign( length( vec2( length( x.xz ).sub( p.x ), x.y ) ).sub( p.y ) );
		} )
		.ElseIf( shape.equal( 5 ), () => {
			const e = vec2( length( x.xz ).sub( p.y ), abs( x.y ).sub( p.x ) );

			d.assign( min( max( e.x, e.y ), 0 ).add( length( max( e, 0 ) ) ) );
		} )
		.ElseIf( shape.equal( 7 ), () => {
		// a segment of two radii: from its -Y end, in the axis' plane
			const h = p.x.mul( 2 );
			const q = vec2( length( x.xz ), x.y.add( p.x ) );
			const b = h.greaterThan( 0 ).select( p.y.sub( p.z ).div( h ), p.y.greaterThanEqual( p.z ).select( 1, -1 ) );
			const top = length( q.sub( vec2( 0, h ) ) ).sub( p.z );

			If( b.greaterThanEqual( 1 ), () => {
				d.assign( length( q ).sub( p.y ) );
			} ).ElseIf( b.lessThanEqual( -1 ), () => {
				d.assign( top );
			} )
				.Else( () => {
					const a = sqrt( float( 1 ).sub( b.mul( b ) ) );
					const k = dot( q, vec2( b.negate(), a ) );

					d.assign( k.lessThan( 0 ).select( length( q ).sub( p.y ),
						k.greaterThan( a.mul( h ) ).select( top, dot( q, vec2( a, b ) ).sub( p.y ) ) ) );
				} );
		} )
		.Else( () => {
			const k0 = length( x.div( p.xyz ) );
			const k1 = length( x.div( p.xyz.mul( p.xyz ) ) );

			d.assign( k1.greaterThan( 0 ).select( k0.mul( k0.sub( 1 ) ).div( k1 ), min( p.x, min( p.y, p.z ) ).negate() ) );
		} );
	return d;
} ).setLayout( {
	name: "cseSdfShape",
	type: "float",
	inputs: [ { name: "shape", type: "int" }, { name: "p", type: "vec4" }, { name: "x", type: "vec3" } ],
} );

/** A sphere around a shape's centre holding all of it (Field/Shapes.ts ShapeRadius). */
export const ShapeRadius = Fn( ( [ shape, p ]: N[] ) => {
	const r = max( p.x, max( p.y, p.z ) ).toVar();

	If( shape.equal( 0 ), () => {
		r.assign( p.x );
	} ).ElseIf( shape.equal( 1 ).or( shape.equal( 2 ) ), () => {
		r.assign( length( p.xyz ) );
	} )
		.ElseIf( shape.equal( 3 ).or( shape.equal( 4 ) ), () => {
			r.assign( p.x.add( p.y ) );
		} )
		.ElseIf( shape.equal( 5 ), () => {
			r.assign( length( p.xy ) );
		} )
		.ElseIf( shape.equal( 7 ), () => {
			r.assign( p.x.add( max( p.y, p.z ) ) );
		} );
	return r;
} ).setLayout( {
	name: "cseSdfShapeRadius",
	type: "float",
	inputs: [ { name: "shape", type: "int" }, { name: "p", type: "vec4" } ],
} );

/** The polynomial smooth minimum of Field/Ops.ts. */
export const SmoothMin = Fn( ( [ a, b, k ]: N[] ) => {
	const gap = abs( a.sub( b ) );
	const h = k.sub( gap ).div( k );

	return gap.lessThan( k ).select( min( a, b ).sub( h.mul( h ).mul( k )
		.mul( 0.25 ) ), min( a, b ) );
} ).setLayout( {
	name: "cseSdfSmoothMin",
	type: "float",
	inputs: [ { name: "a", type: "float" }, { name: "b", type: "float" }, { name: "k", type: "float" } ],
} );

/** v rotated by the conjugate of q (into an edit's frame). */
export const Unrotate = Fn( ( [ q, v ]: N[] ) => {
	const u = q.xyz.negate();
	const t = cross( u, v ).mul( 2 );

	return v.add( t.mul( q.w ) ).add( cross( u, t ) );
} ).setLayout( {
	name: "cseSdfUnrotate",
	type: "vec3",
	inputs: [ { name: "q", type: "vec4" }, { name: "v", type: "vec3" } ],
} );

/** A texel of the materials: first and second id, the second's share, the layer. */
export const DecodeTexel = Fn( ( [ texel ]: N[] ) => {
	const packed = floor( texel.b.mul( 255 ).add( 0.5 ) );

	return vec4(
		floor( texel.r.mul( 255 ).add( 0.5 ) ),
		floor( texel.g.mul( 255 ).add( 0.5 ) ),
		floor( packed.div( 8 ) ).div( 31 ),
		mod( packed, 8 ),
	);
} ).setLayout( { name: "cseSdfDecodeTexel", type: "vec4", inputs: [ { name: "texel", type: "vec4" } ] } );

/** A 3D texture whose slices can be sent alone (CSRender's three.js). */
interface Layered {
	addLayerUpdate( slice: number ): void;
	addBoxUpdate( x: number, y: number, z: number,
		width: number, height: number, depth: number ): void;
}

/** The world's functions over the shading state (SdfNodes.Kit). */
interface Kit {
	volume: N;
	volumeMaterial: N;
	dynamicLayered: N;
	dynamicPlain: N;
	dynamicDistance: N;
	world: N;
	volumeLight: N;
}

/**
 * A scene's SDF shading state: the dynamic edits, the sampled volume, the
 * occluder spheres - uniforms and textures the materials read - and the
 * functions over them.
 */
export class SdfNodes {
	/** Shader call coordinates. Sampled field storage retains its source frame. */
	public constructor( public readonly Basis?: "blender" ) {}

	private FieldVectorInternal( vector: N ): N {
		return this.Basis === "blender" ? vec3( vector.x, vector.z, vector.y.negate() ) : vector;
	}

	/** Shader bounds in the same world axes as World and Volume queries. */
	public get WorldMin(): N {
		return this.Basis === "blender"
			? vec3( this.BoundsMin.x, this.BoundsMin.z.add( this.BoundsSize.z ).negate(), this.BoundsMin.y )
			: this.BoundsMin;
	}

	public get WorldSize(): N {
		return this.Basis === "blender" ? this.BoundsSize.xzy : this.BoundsSize;
	}

	/** Convert a field-space edit's reach into a world-space culling box. */
	public WorldBounds( bounds: Aabb | null ): Aabb | null {
		if ( !bounds || this.Basis !== "blender" ) {
			return bounds;
		}
		return Float64Array.of( bounds[0]!, -bounds[5]!, bounds[1]!, bounds[3]!, -bounds[2]!, bounds[4]! );
	}

	public readonly Dynamic = new SdfDynamicEdits();

	/** Five vec4s an edit (SdfDynamicEdits' packing). */
	public readonly Edits = uniformArray( Array.from( { length: MAX_DYNAMIC_EDITS * EditVec4s }, () => new Vector4() ), "vec4" );

	public readonly EditCount = uniform( 0 );

	/** 1 when an edit's mask leaves a layer out (the layers must be followed). */
	public readonly Layered = uniform( 0 );

	public readonly BoundsMin = uniform( new Vector3() );

	public readonly BoundsSize = uniform( new Vector3( 1, 1, 1 ) );

	public readonly VolumeSize = uniform( new Vector3( 1, 1, 1 ) );

	/** World distance of a byte of 0 or 255. */
	public readonly Range = uniform( 1 );

	/** How dark the world makes the meshes near it, and the first probe's step. */
	public readonly Ao = uniform( new Vector2( 1, 0.25 ) );

	/** The spheres standing for the meshes nearest the camera (centre, radius each). */
	public readonly Occluders = uniformArray( Array.from( { length: MaxOccluders }, () => new Vector4() ), "vec4" );

	public readonly OccluderCount = uniform( 0 );

	/** How far the dynamic edits must move a chunk's surface for it to be cut. */
	public readonly CarveThreshold = uniform( 0.02 );

	/** The distance (R8, linear) and the materials (RGBA8, nearest). */
	public Distance = Placeholder( RedFormat );

	public Materials = Placeholder( RGBAFormat );

	private readonly _distance = texture3D( this.Distance );

	private readonly _materials = texture3D( this.Materials );

	/** Whether a volume came (else the shaders read a world of nothing). */
	public HasVolume = false;

	/**
	 * A formula base marched as it is (a fractal: no texture), set before
	 * the materials are built (SetFormula); null: the sampled volume.
	 */
	public Formula: FormulaNodes | null = null;

	/**
	 * The world in bricks (sdf-design.md 5: memory only near the surface),
	 * set before the materials are built (SetBricks); null: a dense volume.
	 */
	public Bricks: SdfVolume | null = null;

	/** The bricks' map (RGBA8, a texel a cell), as SdfVolume.MapTexels writes it. */
	public BrickMap = Placeholder( RGBAFormat );

	private readonly _brickMap = texture3D( this.BrickMap );

	/** The map's window: its first cell (x, y, z) and a cell's size (w). */
	public readonly BrickInfo = uniform( new Vector4( 0, 0, 0, 1 ) );

	/** Cells along a side of the map; texels along the atlas's sides. */
	public readonly BrickMapSize = uniform( 1 );

	public readonly AtlasSize = uniform( new Vector3( 1, 1, 1 ) );

	/** The map's version as uploaded. */
	private _brickVersion = -1;

	/**
	 * The map's texel of the cell at p, toroidal (a brick's slot with alpha
	 * 255, a solid cell's 254, an empty one's distance in cells to one that
	 * isn't), and whether p is in the window (w of the result: 0 outside).
	 */
	private BrickCellInternal( p: N ): { cell: N; texel: N; inside: N; } {
		const cell = floor( p.div( this.BrickInfo.w ) );
		const local = cell.sub( this.BrickInfo.xyz );
		const size = vec3( this.BrickMapSize );
		const inside = local.x.greaterThanEqual( 0 ).and( local.y.greaterThanEqual( 0 ) )
			.and( local.z.greaterThanEqual( 0 ) )
			.and( local.x.lessThan( size.x ) )
			.and( local.y.lessThan( size.y ) )
			.and( local.z.lessThan( size.z ) );
		// (a texel at its centre with nearest filtering: texelFetch on every backend)
		const texel = this._brickMap.sample( mod( cell, size ).add( 0.5 )
			.div( size ) ).level( 0 )
			.mul( 255 );

		return { cell, texel, inside };
	}

	/** Where p falls in its brick's slot of the atlas (texels): node n of an axis at texel n + 1 of the slot's ten. */
	private BrickTexelInternal( p: N, cell: N, texel: N ): N {
		const node = p.sub( cell.mul( this.BrickInfo.w ) ).div( this.BrickInfo.w.div( 8 ) );

		return floor( texel.xyz.add( 0.5 ) ).mul( 10 )
			.add( 1 )
			.add( node );
	}

	/** A brick world's distance: read at the nearest point of its bounds, at least as far as them. */
	private BrickDistanceInternal( p: N ): N {
		const q = clamp( p, this.BoundsMin, this.BoundsMin.add( this.BoundsSize ) );
		const outside = length( p.sub( q ) );
		const { cell, texel, inside } = this.BrickCellInternal( q );
		const d = float( 0 ).toVar();

		If( inside.not(), () => {
			// outside the window nothing is known
			d.assign( this.Range );
		} ).ElseIf( texel.a.greaterThan( 254.5 ), () => {
			const uvw = this.BrickTexelInternal( q, cell, texel ).add( 0.5 )
				.div( this.AtlasSize );

			d.assign( this._distance.sample( uvw ).level( 0 ).r.sub( 0.5 ).mul( 2 )
				.mul( this.Range ) );
		} )
			.ElseIf( texel.a.greaterThan( 253.5 ), () => {
				d.assign( this.Range.negate() );
			} )
			.Else( () => {
			// empty: the surface lies in a brick k cells away at the nearest
				d.assign( max( this.Range, floor( texel.a.add( 0.5 ) ).sub( 1 )
					.mul( this.BrickInfo.w ) ) );
			} );
		return outside.greaterThan( 0 ).select( max( d, outside ), d );
	}

	/** A brick world's materials: only bricks know them (a hit lies in one). */
	private BrickMaterialInternal( p: N ): N {
		const { cell, texel, inside } = this.BrickCellInternal( p );
		const result = vec4( 0 ).toVar();

		If( inside.and( texel.a.greaterThan( 254.5 ) ), () => {
			const at = floor( this.BrickTexelInternal( p, cell, texel ).add( 0.5 ) );

			result.assign( DecodeTexel( this._materials.sample( at.add( 0.5 ).div( this.AtlasSize ) ).level( 0 ) ) );
		} );
		return result;
	}

	/** The finest detail: a texel's size, or the formula's spacing. */
	public Spacing(): N {
		return this.BoundsSize.x.div( this.VolumeSize.x );
	}

	/** The world's functions laid out: each a function of its own in a shader (the fragment shaders'). */
	private readonly _laid = this.KitInternal( true );

	/**
	 * The same, inlined where called: the vertex shaders' (three.js leaves
	 * a laid-out function's uniforms undeclared in a vertex shader).
	 */
	private readonly _inline = this.KitInternal( false );

	/** The world's functions, laid out or inline, calling each other so. */
	private KitInternal( laid: boolean ): Kit {
		const kit = {} as Kit;
		const Make = ( body: ( inputs: N[] ) => N, layout: object ): N => ( laid ? Fn( body ).setLayout( layout ) : Fn( body ) );

		/**
		 * The volume's distance; outside its box at least the distance to the
		 * box. A formula's asks no detail finer than `detail` (the pixel's cone;
		 * by default the spacing).
		 */
		kit.volume = Make( ( [ p, detail ]: N[] ) => {
			if ( this.Formula ) {
				return this.Formula.Distance( p, detail ).x;
			}
			if ( this.Bricks ) {
				return this.BrickDistanceInternal( p );
			}
			const uvw = p.sub( this.BoundsMin ).div( this.BoundsSize );
			const d = this._distance.sample( uvw ).level( 0 ).r.sub( 0.5 ).mul( 2 )
				.mul( this.Range );
			const outside = length( max( max( this.BoundsMin.sub( p ), p.sub( this.BoundsMin ).sub( this.BoundsSize ) ), 0 ) );

			// inside the box the texel's distance, negative in a solid too
			return outside.greaterThan( 0 ).select( max( d, outside ), d );
		}, { name: "cseSdfVolume", type: "float", inputs: [ { name: "p", type: "vec3" }, { name: "detail", type: "float" } ] } );

		/** The texel at p: its material pair, the second's share and the layer. */
		kit.volumeMaterial = Make( ( [ p ]: N[] ) => {
			if ( this.Bricks ) {
				return this.BrickMaterialInternal( p );
			}
			if ( this.Formula ) {
				// a formula's: the orbit trap fading between the frame's two materials
				return vec4( this.Formula.Frame.element( 2 ).zw, this.Formula.Distance( p, this.Spacing() ).y, 0 );
			}
			const uvw = clamp( p.sub( this.BoundsMin ).div( this.BoundsSize ), 0, 0.9999 );
			const texel = floor( uvw.mul( this.VolumeSize ) ).add( 0.5 )
				.div( this.VolumeSize );

			return DecodeTexel( this._materials.sample( texel ).level( 0 ) );
		}, { name: "cseSdfVolumeMaterial", type: "vec4", inputs: [ { name: "p", type: "vec3" } ] } );

		/**
		 * The dynamic edits applied to a distance d at p, in their order, as
		 * FieldState applies edits, following the surface's layer: an edit merges
		 * with it, or cuts it, only if its mask has that layer.
		 */
		kit.dynamicLayered = Make( ( [ p, start, mask ]: N[] ) => {
			const d = float( start ).toVar();
			const layer = float( -1 ).toVar();

			Loop( MAX_DYNAMIC_EDITS, ( { i }: { i: N; } ) => {
				If( float( i ).greaterThanEqual( this.EditCount ), () => {
					Break();
				} );
				// the edits this point or ray can meet, a bit each
				If( mask.bitAnd( int( 1 ).shiftLeft( i ) ).equal( 0 ), () => {
					Continue();
				} );
				const base = i.mul( EditVec4s );
				const pose = this.Edits.element( base );
				const params = this.Edits.element( base.add( 2 ) );
				const kind = this.Edits.element( base.add( 3 ) );
				const layers = this.Edits.element( base.add( 4 ) );
				const op = int( kind.x.add( 0.5 ) );
				const shape = int( kind.y.add( 0.5 ) );
				const k = kind.z;
				const adds = op.equal( 0 ).or( op.equal( 3 ) );
				const cuts = op.equal( 1 ).or( op.equal( 4 ) );
				// the least the edit's distance can be here: far enough, a union
				// or a subtraction changes nothing and the shape isn't evaluated
				const least = length( p.sub( pose.xyz ) ).sub( ShapeRadius( shape, params ).mul( pose.w ) )
					.sub( k );

				If( adds.select( least.greaterThan( d ), cuts.and( least.greaterThan( d.negate() ) ) ), () => {
					Continue();
				} );
				const maskBits = int( layers.y.add( 0.5 ) );

				// the surface's layer, looked up only when a mask needs it
				If( maskBits.notEqual( 255 ).and( layer.lessThan( 0 ) ), () => {
					layer.assign( kit.volumeMaterial( p ).w );
				} );
				const merges = maskBits.equal( 255 ).or( maskBits.bitAnd( int( 1 ).shiftLeft( int( max( layer, 0 ).add( 0.5 ) ) ) ).notEqual( 0 ) );

				// a cut reaches only its mask's layers
				If( adds.not().and( merges.not() ), () => {
					Continue();
				} );
				const local = Unrotate( this.Edits.element( base.add( 1 ) ), p.sub( pose.xyz ) ).div( pose.w );
				const e = Shape( shape, params, local ).mul( pose.w );
				const blends = op.greaterThanEqual( 3 ).and( k.greaterThan( 0 ) )
					.and( merges );
				const other = cuts.select( e.negate(), e );

				If( adds, () => {
					const w = blends.select( clamp( d.sub( e ).div( k )
						.mul( 0.5 )
						.add( 0.5 ), 0, 1 ), e.lessThan( d ).select( 1, 0 ) );

					d.assign( blends.select( SmoothMin( d, e, k ), min( d, e ) ) );
					If( w.greaterThan( 0.5 ), () => {
						layer.assign( floor( log2( layers.x.add( 0.5 ) ) ) );
					} );
				} ).Else( () => {
					d.assign( blends.select( SmoothMin( d.negate(), other.negate(), k ).negate(), max( d, other ) ) );
				} );
			} );
			return d;
		}, { name: "cseSdfDynamicLayered", type: "float", inputs: [ { name: "p", type: "vec3" }, { name: "start", type: "float" }, { name: "mask", type: "int" } ] } );

		/** The distance alone, every edit merging with everything (no layers). */
		kit.dynamicPlain = Make( ( [ p, start, mask ]: N[] ) => {
			const d = float( start ).toVar();

			Loop( MAX_DYNAMIC_EDITS, ( { i }: { i: N; } ) => {
				If( float( i ).greaterThanEqual( this.EditCount ), () => {
					Break();
				} );
				// the edits this point or ray can meet, a bit each
				If( mask.bitAnd( int( 1 ).shiftLeft( i ) ).equal( 0 ), () => {
					Continue();
				} );
				const base = i.mul( EditVec4s );
				const pose = this.Edits.element( base );
				const params = this.Edits.element( base.add( 2 ) );
				const kind = this.Edits.element( base.add( 3 ) );
				const op = int( kind.x.add( 0.5 ) );
				const shape = int( kind.y.add( 0.5 ) );
				const k = kind.z;
				const adds = op.equal( 0 ).or( op.equal( 3 ) );
				const cuts = op.equal( 1 ).or( op.equal( 4 ) );
				const least = length( p.sub( pose.xyz ) ).sub( ShapeRadius( shape, params ).mul( pose.w ) )
					.sub( k );

				If( adds.select( least.greaterThan( d ), cuts.and( least.greaterThan( d.negate() ) ) ), () => {
					Continue();
				} );
				const local = Unrotate( this.Edits.element( base.add( 1 ) ), p.sub( pose.xyz ) ).div( pose.w );
				const e = Shape( shape, params, local ).mul( pose.w );
				const other = cuts.select( e.negate(), e );
				const smooth = op.greaterThanEqual( 3 ).and( k.greaterThan( 0 ) );

				d.assign( adds.select(
					smooth.select( SmoothMin( d, e, k ), min( d, e ) ),
					smooth.select( SmoothMin( d.negate(), other.negate(), k ).negate(), max( d, other ) ),
				) );
			} );
			return d;
		}, { name: "cseSdfDynamicPlain", type: "float", inputs: [ { name: "p", type: "vec3" }, { name: "start", type: "float" }, { name: "mask", type: "int" } ] } );

		/**
		 * The dynamic edits on a distance (the layers followed only if a mask
		 * needs them) - one of the two loops run, not both (a select would
		 * build and run each: twice the shader, which compiles for seconds).
		 */
		kit.dynamicDistance = Make( ( [ p, d, mask ]: N[] ) => {
			const result = float( 0 ).toVar();

			If( this.Layered.lessThan( 0.5 ), () => {
				result.assign( kit.dynamicPlain( p, d, mask ) );
			} ).Else( () => {
				result.assign( kit.dynamicLayered( p, d, mask ) );
			} );
			return result;
		}, { name: "cseSdfDynamic", type: "float", inputs: [ { name: "p", type: "vec3" }, { name: "d", type: "float" }, { name: "mask", type: "int" } ] } );

		/** The world's distance at p: the volume with the dynamic edits of mask on it. */
		kit.world = Make( ( [ p, mask, detail ]: N[] ) => kit.dynamicDistance( p, kit.volume( p, detail ), mask ), { name: "cseSdfWorld", type: "float", inputs: [ { name: "p", type: "vec3" }, { name: "mask", type: "int" }, { name: "detail", type: "float" } ] } );

		/**
		 * How much light the world leaves a point with normal n: two probes along
		 * the normal, one and three steps out (contact, then a wall around).
		 */
		kit.volumeLight = Make( ( [ p, n ]: N[] ) => {
			const step = this.Ao.y;
			const near = p.add( n.mul( step ) );
			const far = p.add( n.mul( step.mul( 3 ) ) );
			const dNear = kit.world( near, int( AllEdits ), this.Spacing() );
			const dFar = kit.world( far, int( AllEdits ), this.Spacing() );
			const occlusion = clamp( step.sub( dNear ).div( step ), 0, 1 )
				.add( clamp( step.mul( 3 ).sub( dFar )
					.div( step.mul( 3 ) ), 0, 1 ).mul( 0.5 ) );

			return float( 1 ).sub( this.Ao.x.mul( occlusion ).div( 1.5 ) );
		}, { name: "cseSdfVolumeLight", type: "float", inputs: [ { name: "p", type: "vec3" }, { name: "n", type: "vec3" } ] } );
		return kit;
	}

	// The functions as the materials call them: each a function of its own in
	// a shader (laid out), called wherever it's needed - not its code again
	// at every call (the hulls' and tier B's shaders compiled for many
	// seconds so); what isn't given, its default.

	/** The volume's distance at p (a formula's: no detail finer than `detail`, by default the spacing). */
	public Volume( p: N, detail?: N ): N {
		return this._laid.volume( this.FieldVectorInternal( p ), detail ?? this.Spacing() );
	}

	/** The texel at p: its material pair, the second's share and the layer. */
	public VolumeMaterial( p: N ): N {
		return this._laid.volumeMaterial( this.FieldVectorInternal( p ) );
	}

	/** The dynamic edits of mask on a distance d at p. */
	public DynamicDistance( p: N, d: N | number, mask: N | number ): N {
		return this._laid.dynamicDistance( this.FieldVectorInternal( p ), float( d ), int( mask ) );
	}

	/** The world's distance at p: the volume with the dynamic edits of mask on it. */
	public World( p: N, mask: N | number, detail?: N ): N {
		return this._laid.world( this.FieldVectorInternal( p ), int( mask ), detail ?? this.Spacing() );
	}

	/** How much of the sky the occluder spheres leave a point with normal n. */
	public OccluderLight( p: N, n: N ): N {
		return this._occluderLight( this.FieldVectorInternal( p ), this.FieldVectorInternal( n ) );
	}

	/** How much light the world leaves a point with normal n (in a vertex shader). */
	public VertexVolumeLight( p: N, n: N ): N {
		return this._inline.volumeLight( this.FieldVectorInternal( p ), this.FieldVectorInternal( n ) );
	}

	/** DynamicDistance in a vertex shader. */
	public VertexDynamicDistance( p: N, d: N | number, mask: N | number ): N {
		return this._inline.dynamicDistance( this.FieldVectorInternal( p ), float( d ), int( mask ) );
	}

	/**
	 * How much of the sky the occluder spheres leave a point with normal n:
	 * each blocks the cosine-weighted share of the sky it covers, (r / l)^2
	 * cos - never all of it (inside the sphere stands a mesh, not a ball);
	 * four radii away a sphere is skipped.
	 */
	private readonly _occluderLight = Fn( ( [ p, n ]: N[] ) => {
		const visible = float( 1 ).toVar();

		Loop( MaxOccluders, ( { i }: { i: N; } ) => {
			If( float( i ).greaterThanEqual( this.OccluderCount ), () => {
				Break();
			} );
			const sphere = this.Occluders.element( i );
			const to = sphere.xyz.sub( p ).toVar();
			const l2 = max( dot( to, to ), 1e-6 );
			const r2 = sphere.w.mul( sphere.w );

			If( l2.lessThan( r2.mul( 16 ) ), () => {
				const cosine = dot( n, to ).div( sqrt( l2 ) );

				visible.mulAssign( float( 1 ).sub( min( max( cosine, 0 ).mul( r2 )
					.div( l2 ), 0.8 ) ) );
			} );
		} );
		return visible;
	} ).setLayout( { name: "cseSdfOccluders", type: "float", inputs: [ { name: "p", type: "vec3" }, { name: "n", type: "vec3" } ] } );


	/** The colour functions made, a palette each. */
	private readonly _editColors = new Map<N, N>();

	/**
	 * The colour at p as the dynamic edits of mask leave it: where an edit
	 * shows, `color` (a var) fades towards its material's in `palette` (eight
	 * vec4), as the edits apply in their order.
	 */
	public EditColors( p: N, mask: N, palette: N, color: N ): void {
		let Colors = this._editColors.get( palette );

		if ( !Colors ) {
			Colors = Fn( ( [ p, mask, start ]: N[] ) => {
				const d = this._laid.volume( p, this.Spacing() ).toVar();
				const color = start.toVar();

				Loop( MAX_DYNAMIC_EDITS, ( { i }: { i: N; } ) => {
					If( float( i ).greaterThanEqual( this.EditCount ), () => {
						Break();
					} );
					If( mask.bitAnd( int( 1 ).shiftLeft( i ) ).equal( 0 ), () => {
						Continue();
					} );
					const base = i.mul( EditVec4s );
					const pose = this.Edits.element( base );
					const params = this.Edits.element( base.add( 2 ) );
					const kind = this.Edits.element( base.add( 3 ) );
					const op = int( kind.x.add( 0.5 ) );
					const k = kind.z;
					const adds = op.equal( 0 ).or( op.equal( 3 ) );
					const cuts = op.equal( 1 ).or( op.equal( 4 ) );
					const local = Unrotate( this.Edits.element( base.add( 1 ) ), p.sub( pose.xyz ) ).div( pose.w );
					const e = Shape( int( kind.y.add( 0.5 ) ), params, local ).mul( pose.w );
					const other = cuts.select( e.negate(), e );
					const smooth = op.greaterThanEqual( 3 ).and( k.greaterThan( 0 ) );
					const w = adds.select(
						smooth.select( clamp( d.sub( e ).div( k )
							.mul( 0.5 )
							.add( 0.5 ), 0, 1 ), e.lessThan( d ).select( 1, 0 ) ),
						smooth.select( clamp( other.sub( d ).div( k )
							.mul( 0.5 )
							.add( 0.5 ), 0, 1 ), other.greaterThan( d ).select( 1, 0 ) ),
					);

					color.assign( mix( color, palette.element( int( kind.w.add( 0.5 ) ).bitAnd( 7 ) ).xyz, w ) );
					d.assign( adds.select(
						smooth.select( SmoothMin( d, e, k ), min( d, e ) ),
						smooth.select( SmoothMin( d.negate(), other.negate(), k ).negate(), max( d, other ) ),
					) );
				} );
				return color;
			} ).setLayout( { name: `cseSdfEditColors${ this._editColors.size }`, type: "vec3", inputs: [ { name: "p", type: "vec3" }, { name: "mask", type: "int" }, { name: "start", type: "vec3" } ] } );
			this._editColors.set( palette, Colors );
		}
		color.assign( Colors( this.FieldVectorInternal( p ), int( mask ), color ) );
	}

	/** The dynamic edits the renderer got (SdfDynamicEdits.Packed), into the uniforms. */
	/** The occluder spheres: x, y, z, radius each, `count` of them. */
	public SetOccluders( spheres: Float32Array, count: number ): void {
		const array = this.Occluders.array as Vector4[];

		for ( let i = 0; i < count; i++ ) {
			array[i]!.fromArray( spheres, i * 4 );
			if ( this.Basis === "blender" ) {
				const sphere = array[i]!;
				const y = sphere.y;
				sphere.y = sphere.z;
				sphere.z = -y;
			}
		}
		this.OccluderCount.value = count;
	}

	public SetDynamic( packed: Float32Array ): void {
		if ( this.Basis === "blender" ) {
			packed = packed.slice();
			ReorientDynamicPoses( packed, "legacy" );
		}
		this.Dynamic.Load( packed );
		const data = this.Dynamic.Data;

		this.Edits.array.forEach( ( v: Vector4, i: number ) => ( v as Vector4 ).fromArray( data, i * 4 ) );
		this.EditCount.value = this.Dynamic.Count;
		this.Layered.value = this.Dynamic.Layered ? 1 : 0;
	}

	/**
	 * A volume: the distance and the materials split out of its texels
	 * (distance, material, second material, mix and layer: four bytes, the
	 * mix and layer packed) into two 3D textures. A volume of the same shape
	 * updates the textures it has: only its slices from `First` on, as a
	 * partial SdfVolumeData carries them.
	 */
	public SetVolume( volume: SdfVolumeData ): void {
		volume = ReorientVolume( volume, "legacy" );
		const [ nx, ny, nz ] = volume.Resolution;
		const slice = nx * ny;
		const [ x, y, z, width, height, depth ] = RegionOf( volume );
		const same = this.HasVolume
			&& this.Distance.image.width === nx
			&& this.Distance.image.height === ny
			&& this.Distance.image.depth === nz;

		if ( !same ) {
			this.Distance.dispose();
			this.Materials.dispose();
			this.Distance = Volume3D( new Uint8Array( slice * nz ), volume, RedFormat, LinearFilter );
			this.Materials = Volume3D( new Uint8Array( slice * nz * 4 ), volume, RGBAFormat, NearestFilter );
			this._distance.value = this.Distance;
			this._materials.value = this.Materials;
		}
		const distance = this.Distance.image.data as Uint8Array;
		const materials = this.Materials.image.data as Uint8Array;
		const data = volume.Data;

		let t = 0;

		for ( let k = 0; k < depth; k++ ) {
			for ( let j = 0; j < height; j++ ) {
				let at = x + ( y + j ) * nx + ( z + k ) * slice;

				for ( let i = 0; i < width; i++, at++, t++ ) {
					distance[at] = data[t * 4]!;
					materials[at * 4] = data[t * 4 + 1]!;
					materials[at * 4 + 1] = data[t * 4 + 2]!;
					materials[at * 4 + 2] = data[t * 4 + 3]!;
				}
			}
		}
		// the same volume: only the slices that came sent again
		if ( same && this.Distance.userData["cseSent"] === true
			&& this.Materials.userData["cseSent"] === true ) {
			( this.Distance as unknown as Layered ).addBoxUpdate(
				x, y, z, width, height, depth,
			);
			( this.Materials as unknown as Layered ).addBoxUpdate(
				x, y, z, width, height, depth,
			);
		}
		this.Distance.needsUpdate = true;
		this.Materials.needsUpdate = true;
		this.BoundsMin.value.fromArray( volume.Min );
		this.BoundsSize.value.set( nx, ny, nz ).multiplyScalar( volume.Spacing );
		this.VolumeSize.value.set( nx, ny, nz );
		this.Range.value = volume.Range;
		this.HasVolume = true;
	}

	/**
	 * A formula base marched over a box, to a spacing (its finest detail),
	 * instead of a sampled volume - before the materials are built.
	 */
	public SetFormula( base: FormulaBase, box: Aabb, spacing: number ): void {
		const size = new Vector3( box[3]! - box[0]!, box[4]! - box[1]!, box[5]! - box[2]! );

		this.Formula = new FormulaNodes( base );
		this.BoundsMin.value.set( box[0]!, box[1]!, box[2]! );
		this.BoundsSize.value.copy( size );
		this.VolumeSize.value.copy( size ).divideScalar( spacing );
		// as far as the box reaches: the formula's distances aren't clamped
		this.Range.value = size.length();
		this.HasVolume = true;
	}

	/**
	 * The world in bricks instead of a dense volume (before the materials
	 * are built): its atlases as the distance and materials textures, its
	 * map, the window's bounds.
	 */
	public SetBricks( volume: SdfVolume ): void {
		const atlas = volume.Atlas;
		const m = volume.Map.Size;

		this.Bricks = volume;
		this.Distance.dispose();
		this.Materials.dispose();
		this.BrickMap.dispose();
		this.Distance = Atlas3D( atlas.Data, atlas.Size, RedFormat, LinearFilter );
		this.Materials = Atlas3D( atlas.Materials, atlas.Size, RGBAFormat, NearestFilter );
		this.BrickMap = Atlas3D( new Uint8Array( m * m * m * 4 ), [ m, m, m ], RGBAFormat, NearestFilter );
		this._distance.value = this.Distance;
		this._materials.value = this.Materials;
		this._brickMap.value = this.BrickMap;
		this.AtlasSize.value.set( ...atlas.Size );
		this.BrickMapSize.value = m;
		this.Range.value = volume.Range;
		this._brickVersion = -1;
		this.UpdateBricks();
		this.HasVolume = true;
	}

	/** Before a frame: the bricks built and the map moved since, uploaded. */
	public UpdateBricks(): void {
		const volume = this.Bricks;

		if ( !volume ) {
			return;
		}
		const dirty = volume.Atlas.TakeDirty();

		if ( dirty.length > 0 ) {
			// once sent whole, only the slices of the bricks written (the
			// whole atlases were megabytes a pit: frames of 10 ms and more)
			for ( const texture of [ this.Distance, this.Materials ] ) {
				if ( texture.userData["cseSent"] === true ) {
					for ( const slot of dirty ) {
						const z = volume.Atlas.SlotOrigin( slot )[2];

						for ( let slice = z; slice < z + BRICK_STORED; slice++ ) {
							( texture as unknown as Layered ).addLayerUpdate( slice );
						}
					}
				}
				texture.needsUpdate = true;
			}
		}
		if ( volume.Version !== this._brickVersion ) {
			this._brickVersion = volume.Version;
			volume.MapTexels( this.BrickMap.image.data as Uint8Array );
			this.BrickMap.needsUpdate = true;
		}
		const map = volume.Map;
		const [ x, y, z ] = map.Origin;
		const bounds = volume.Bounds;
		const side = map.Size * map.CellSize;

		this.BrickInfo.value.set( x, y, z, map.CellSize );
		if ( bounds ) {
			this.BoundsMin.value.set( bounds[0]!, bounds[1]!, bounds[2]! );
			this.BoundsSize.value.set( bounds[3]! - bounds[0]!, bounds[4]! - bounds[1]!, bounds[5]! - bounds[2]! );
		} else {
			this.BoundsMin.value.set( x * map.CellSize, y * map.CellSize, z * map.CellSize );
			this.BoundsSize.value.setScalar( side );
		}
		this.VolumeSize.value.copy( this.BoundsSize.value ).divideScalar( volume.Spacing );
	}

	public Dispose(): void {
		this.BrickMap.dispose();
		this.Distance.dispose();
		this.Materials.dispose();
	}
}

function Volume3D(
	data: Uint8Array,
	volume: SdfVolumeData,
	format: typeof RedFormat | typeof RGBAFormat,
	filter: typeof LinearFilter | typeof NearestFilter,
): Data3DTexture {
	const texture = new Data3DTexture( data, ...volume.Resolution );

	texture.format = format;
	texture.type = UnsignedByteType;
	texture.minFilter = texture.magFilter = filter;
	texture.unpackAlignment = 1;
	texture.needsUpdate = true;
	// Partial updates are safe only after both initial textures were uploaded.
	texture.userData["cseSent"] = false;
	texture.onUpdate = () => {
		texture.userData["cseSent"] = true;
	};
	return texture;
}

/** A 3D texture of bytes over data of a size (the bricks' atlases and map). */
function Atlas3D(
	data: Uint8Array,
	size: Readonly<[ number, number, number ]>,
	format: typeof RedFormat | typeof RGBAFormat,
	filter: typeof LinearFilter | typeof NearestFilter,
): Data3DTexture {
	const texture = new Data3DTexture( data, ...size );

	texture.format = format;
	texture.type = UnsignedByteType;
	texture.minFilter = texture.magFilter = filter;
	texture.unpackAlignment = 1;
	texture.needsUpdate = true;
	// sent whole the first time: slices alone only after that
	texture.userData["cseSent"] = false;
	texture.onUpdate = () => {
		texture.userData["cseSent"] = true;
	};
	return texture;
}
