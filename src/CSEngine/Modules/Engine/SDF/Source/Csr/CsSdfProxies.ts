// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/* eslint-disable @cse/max-len -- shader code: long expressions read best whole */
import {
	Color,
	IcosahedronGeometry,
	InstancedBufferAttribute,
	InstancedMesh,
	MeshBasicNodeMaterial,
	MeshLambertNodeMaterial,
	type Light,
	type NodeBuilder,
	type Side,
	type Texture,
	SRGBColorSpace,
	Vector3,
	Vector4,
	type Scene,
} from "three/webgpu";
import * as Tsl from "three/tsl";
import type { CsLights } from "@cse/render";
import { SdfDynamicEdits } from "../Edits/SdfDynamicEdits";
import { SdfOp } from "../Edits/SdfEdit";
import { ShapeRadius } from "../Field/Shapes";
import type { Aabb } from "../Spatial/Aabb";
import type { Rgb } from "./CsSdfMeshLayer";
import { CsSdfPointCloud } from "./CsSdfPoints";
import { AllEdits, type SdfNodes } from "./SdfTsl";

/* eslint-disable @typescript-eslint/no-explicit-any -- TSL's nodes typed loosely here: proxies of every type, swizzles and all */
type N = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const {
	bool, diffuseColor, lights, transformDirection,
	Break, Fn, If, Loop, abs, attribute, cameraNear, cameraFar, cameraPosition, cameraViewMatrix, clamp, dot,
	float, int, length, max, min, mix, normalize, positionWorld, sqrt, uniform, uniformArray, vec2, vec3, vec4,
	cameraProjectionMatrix, cameraWorldMatrix, floor, screenSize, screenUV, texture, viewZToOrthographicDepth, viewZToPerspectiveDepth,
} = Tsl as unknown as Record<string, N>;

/**
 * An icosphere of one subdivision lies inside its sphere: its faces are
 * nearer to the centre than its corners, so scaled by this, it holds the
 * whole sphere - hardly more pixels than it.
 */
/** Points on an added edit. Enough to read as a ball, not a march. */
const ShellPoints = 24;

/** Steps a hull's march takes at most (a hull is small). */
/** The hull is only 10 % larger than the edit, so the march is a short gap. */
const HullSteps = 24;

/** Point lights the march takes at most. */
export const MaxPointLights = 4;

/** What the march lights the world with: the scene's lights, as uniforms. */
export class SdfLighting {
	/** The way the sun shines, and its colour. */
	public readonly SunDirection = uniform( new Vector3( -0.4, -1, -0.5 ) );

	public readonly SunColor = uniform( new Color( 0.7, 0.7, 0.7 ) );

	public readonly SkyColor = uniform( new Color( 0.65, 0.65, 0.65 ) );

	public readonly GroundColor = uniform( new Color( 0.16, 0.16, 0.2 ) );

	/** Two vec4s a light: position and range, colour times intensity. */
	public readonly Points = uniformArray( Array.from( { length: MaxPointLights * 2 }, () => new Vector4() ), "vec4" );

	public readonly PointCount = uniform( 0 );

	/** Eight material colours (linear). */
	public readonly Palette = uniformArray( Array.from( { length: 8 }, () => new Vector4( 1, 1, 1, 1 ) ), "vec4" );

	/** Takes the scene's lights (the sky, the sun, its point lights). */
	public From( lights: CsLights ): void {
		const sun = lights.Sun;

		this.SunDirection.value.subVectors( sun.target.position, sun.position ).normalize();
		this.SunColor.value.copy( sun.color ).multiplyScalar( sun.intensity / Math.PI );
		this.SkyColor.value.copy( lights.Sky.color ).multiplyScalar( lights.Sky.intensity / Math.PI );
		this.GroundColor.value.copy( lights.Sky.groundColor ).multiplyScalar( lights.Sky.intensity / Math.PI );
		const points = lights.Points.slice( 0, MaxPointLights );

		points.forEach( ( light, k ) => {
			( this.Points.array[k * 2] as Vector4 ).set( light.position.x, light.position.y, light.position.z, light.distance || 1e6 );
			( this.Points.array[k * 2 + 1] as Vector4 ).set( light.color.r * light.intensity, light.color.g * light.intensity, light.color.b * light.intensity, 0 );
		} );
		this.PointCount.value = points.length;
	}

	/** The material colours (sRGB, as the engine gives colours). */
	public SetPalette( palette: readonly Rgb[] ): void {
		const color = new Color();

		for ( let i = 0; i < 8; i++ ) {
			const c = palette[i % palette.length]!;

			color.setRGB( c.r, c.g, c.b, SRGBColorSpace );
			( this.Palette.array[i] as Vector4 ).set( color.r, color.g, color.b, 1 );
		}
	}
}

/**
 * The march: from the camera along the pixel's ray, within a sphere (a
 * hull's, or round the volume's box) and the box, in the world with the
 * edits of a mask, `steps` at most. Gives how far along the ray the surface
 * is (x), whether the ray met it (y), and the field there as last read (z).
 */
/**
 * Where a ray is within the volume's box (slabs) and a sphere - outside the
 * box the field is only the distance to it: from (start), to (far), and
 * whether it is in them at all (ok).
 */
function Span( nodes: SdfNodes, ro: N, rd: N, sphere: N ): { start: N; far: N; ok: N; } {
	const oc = ro.sub( sphere.xyz );
	const b = dot( oc, rd );
	const disc = b.mul( b ).sub( dot( oc, oc ).sub( sphere.w.mul( sphere.w ) ) );
	const inverse = vec3( 1 ).div( rd );
	const t0 = nodes.BoundsMin.sub( ro ).mul( inverse );
	const t1 = nodes.BoundsMin.add( nodes.BoundsSize ).sub( ro )
		.mul( inverse );
	const low = min( t0, t1 );
	const high = max( t0, t1 );
	const enter = max( max( low.x, low.y ), low.z );
	const exit = min( min( high.x, high.y ), high.z );
	const root = sqrt( max( disc, 0 ) );

	return {
		start: max( max( b.negate().sub( root ), enter ), 0 ),
		far: min( b.negate().add( root ), exit ),
		ok: disc.greaterThanEqual( 0 ).and( exit.greaterThan( max( enter, 0 ) ) ),
	};
}

/** The width of a pixel a metre away (of the frame drawn: the screen). */
function PixelAngle(): N {
	return float( 2 ).div( cameraProjectionMatrix.element( 1 ).element( 1 )
		.mul( screenSize.y ) );
}

/**
 * The cone march's starts for the frame (CsSdfRaymarchLayer): a texel of
 * the texture a tile of the screen, how far along its rays nothing was met
 * (0: unknown; 1e6: nothing at all), and its cones' radius a unit away.
 */
export interface ConeStart {
	Texture: Texture;
	Tan: N;
}

/**
 * The light buffer (sdf-design.md 21.8 item 6): the soft shadow, the
 * occlusion and how far along its ray (r, g, b; b 0: nothing there) of a
 * coarser grid of the screen's rays, marched in a pass of its own.
 */
export interface LightBuffer {
	Texture: Texture;
	/** Its texels across and down. */
	Size: N;
}

/**
 * The shadow and occlusion at this pixel t along its ray, from the light
 * buffer's four nearest texels that saw the same surface (as far along
 * their rays, within `tolerance`), weighed by nearness - else the one
 * nearest in depth (an edge, softened a little).
 */
function LightFrom( light: LightBuffer, t: N, tolerance: N ): N {
	return Fn( () => {
		const at = screenUV.mul( light.Size ).sub( 0.5 );
		const base = floor( at );
		const f = at.sub( base );
		const sum = vec3( 0 ).toVar();
		const nearest = vec2( 1 ).toVar();
		const gap = float( 1e30 ).toVar();

		for ( const [ i, j ] of [ [ 0, 0 ], [ 1, 0 ], [ 0, 1 ], [ 1, 1 ] ] as const ) {
			const uv = clamp( base.add( vec2( i, j ) ), vec2( 0 ), light.Size.sub( 1 ) ).add( 0.5 )
				.div( light.Size );
			const s = texture( light.Texture, uv ).toVar();
			const w = ( i === 0 ? float( 1 ).sub( f.x ) : f.x ).mul( j === 0 ? float( 1 ).sub( f.y ) : f.y );
			const there = s.z.greaterThan( 0 );
			const apart = abs( s.z.sub( t ) );

			If( there.and( apart.lessThan( tolerance ) ), () => {
				sum.addAssign( vec3( s.xy, 1 ).mul( max( w, 1e-3 ) ) );
			} );
			If( there.and( apart.lessThan( gap ) ), () => {
				gap.assign( apart );
				nearest.assign( s.xy );
			} );
		}
		return sum.z.greaterThan( 0 ).select( sum.xy.div( max( sum.z, 1e-6 ) ), nearest );
	} )();
}

function March( nodes: SdfNodes, ro: N, rd: N, sphere: N, mask: N, stepScale: N, relaxation: N, steps: number, cone: ConeStart | null ): N {
	return Fn( () => {
		const h = nodes.BoundsSize.x.div( nodes.VolumeSize.x );
		const pixel = PixelAngle();
		const span = Span( nodes, ro, rd, sphere );
		const result = vec3( 0, 0, 0 ).toVar();

		If( span.ok, () => {
			const t = span.start.toVar();
			const far = span.far;
			// a shadow map's texel is far wider than the volume's: coarse steps
			// are enough there, and half as many of them (as Babylon's caster)
			const caster = Orthographic();
			const near = caster.select( h.mul( 0.25 ), h.mul( 0.05 ) );
			const most = caster.select( int( steps / 2 ), int( steps ) );

			// nothing nearer along this ray than where its tile's cone stopped,
			// less the cone's radius there (the field's distances are bounds) -
			// the frame's camera only (not the shadow maps')
			if ( cone ) {
				If( Orthographic().not(), () => {
					const stop = texture( cone.Texture, screenUV ).r;

					If( stop.greaterThan( 0 ), () => {
						t.assign( max( t, stop.mul( float( 1 ).sub( cone.Tan ) ) ) );
					} );
				} );
			}
			const omega = float( relaxation ).toVar();
			const previous = float( 0 ).toVar();
			const stride = float( 0 ).toVar();

			// over-relaxed (Keinert et al., "Enhanced Sphere Tracing"): steps
			// longer than the distance while the spheres of two steps still
			// overlap; where they don't, back to the last safe step
			Loop( steps, ( { i }: { i: N; } ) => {
				If( i.greaterThanEqual( most ), () => {
					Break();
				} );
				// the cone met nothing: neither will the ray
				if ( cone ) {
					If( t.greaterThan( far ), () => {
						Break();
					} );
				}
				// no detail finer than the pixel's cone there (a formula's
				// alone: a volume's detail is its texel)
				const d = nodes.World( ro.add( rd.mul( t ) ), mask, nodes.Formula ? max( t.mul( pixel ), nodes.Spacing().mul( 0.05 ) ) : undefined );
				const r = abs( d ).mul( stepScale );

				If( omega.greaterThan( 1 ).and( d.lessThan( 0 ).or( r.add( previous ).lessThan( stride ) ) ), () => {
					t.addAssign( previous.sub( stride ) );
					stride.assign( previous );
					omega.assign( 1 );
				} ).Else( () => {
					result.z = d;
					If( d.lessThan( max( t.mul( 0.0015 ), near ) ), () => {
						result.x = t;
						result.y = 1;
						Break();
					} );
					stride.assign( max( r.mul( omega ), h.mul( 0.1 ) ) );
					previous.assign( r );
					t.addAssign( stride );
					If( t.greaterThan( far ), () => {
						Break();
					} );
				} );
			} );
		} );
		return result;
	} )();
}

/** The camera's projection is orthographic (the sun's shadow maps'). */
function Orthographic(): N {
	return cameraProjectionMatrix.element( 3 ).element( 3 )
		.greaterThan( 0.5 );
}

/**
 * A pixel's ray: from the eye through it; for an orthographic camera
 * along its view, from in front of the hull's sphere.
 */
function Ray( sphere: N ): { ro: N; rd: N; } {
	const forward = normalize( cameraWorldMatrix.mul( vec4( 0, 0, -1, 0 ) ).xyz );
	const rd = Orthographic().select( forward, normalize( positionWorld.sub( cameraPosition ) ) )
		.toVar( "cseRayDirection" );
	const ro = Orthographic().select( positionWorld.sub( rd.mul( sphere.w.mul( 4 ) ) ), cameraPosition )
		.toVar( "cseRayOrigin" );

	return { ro, rd };
}

/** What a march draws within, and how. */
export interface MarchOptions {
	/** The sphere marched within (centre, radius). */
	Sphere: N;
	/** The dynamic edits marched (a bit each). */
	Mask: N;
	/**
	 * Drawn only where the edits move the surface this far at least (a hull:
	 * elsewhere the chunks draw it); null: wherever the march hits.
	 */
	Threshold: N | null;
	Steps: number;
	/** Over-relaxation of the steps (1: none). */
	Relaxation: number;
	/** Which faces run it (a box seen from inside: the back ones). */
	Side?: Side;
	/** Where the cone march left each tile's rays (null: from the box). */
	Cone?: ConeStart | null;
	/**
	 * The light buffer the frame reads its soft shadow and occlusion from
	 * (null: each pixel marches its own).
	 */
	Light?: LightBuffer | null;
	/**
	 * The lights three.js lights it by - the sky and the sun, the sun's
	 * shadow maps on it (the scene's meshes shadow the world) - else all of
	 * the scene's. The point lights it lights itself (the march's point,
	 * not the faces drawn).
	 */
	Lights?: Light[];
	/**
	 * The sun lit by the march alone - without the sun's shadow maps, its
	 * soft shadow marched still (else three.js lights it, the maps' shadow
	 * times the marched one). Lights then holds the sky alone.
	 */
	MarchedSun?: boolean;
}

/**
 * Lambert with the march's colour: set where three.js sets the diffuse
 * colour - in this material alone, so the shadow maps (which draw with a
 * material of their own, taking the mask and the depth) never build it.
 */
class MarchLambertMaterial extends MeshLambertNodeMaterial {
	public Albedo: N = null;

	/** (three.js's, not in its types yet) */
	public declare emissiveNode: N;

	public override setupDiffuseColor( builder: NodeBuilder ): void {
		super.setupDiffuseColor( builder );
		diffuseColor.assign( vec4( this.Albedo, 1 ) );
	}
}

/**
 * The material a march draws with: the march, then the surface lit by
 * three.js as the chunks are (Lambert: the sky, the sun and its shadow
 * maps), at the march's point and normal - with the occlusion on the sky,
 * the soft shadow marched through the world on the sun's, the point lights
 * as the Babylon renderer lit them - and its depth, so it sorts with every
 * other mesh.
 */
export function MarchMaterial( nodes: SdfNodes, lighting: SdfLighting, options: MarchOptions ): MeshLambertNodeMaterial {
	const material = new MarchLambertMaterial();

	material.side = options.Side ?? material.side;
	const { Sphere: sphere, Mask: mask } = options;
	const { ro, rd } = Ray( sphere );
	const march = March( nodes, ro, rd, sphere, mask, float( 0.9 ), float( options.Relaxation ), options.Steps, options.Cone ?? null ).toVar( "cseMarch" );
	const light = options.Light ?? null;
	const p = ro.add( rd.mul( march.x ) ).toVar( "cseHit" );
	const h = nodes.BoundsSize.x.div( nodes.VolumeSize.x );

	// the normal: the field's gradient by a tetrahedron of four taps, in a
	// loop - the world is inlined where it's read (it reads uniforms: no
	// function of its own), so a tap written out four times would be four
	// copies of it to compile
	const n = Fn( () => {
		const e = h.mul( 0.5 );
		const gradient = vec3( 0 ).toVar();

		Loop( 4, ( { i }: { i: N; } ) => {
			const corner = vec3(
				i.equal( 0 ).or( i.equal( 3 ) )
					.select( 1, -1 ),
				i.equal( 2 ).or( i.equal( 3 ) )
					.select( 1, -1 ),
				i.equal( 1 ).or( i.equal( 3 ) )
					.select( 1, -1 ),
			);

			gradient.addAssign( corner.mul( nodes.World( p.add( corner.mul( e ) ), mask ) ) );
		} );
		return normalize( gradient );
	} )().toVar( "cseNormal" );
	// two probes along the normal (in a loop, as the normal's taps)
	const ao = Fn( () => {
		const occlusion = float( 0 ).toVar();

		Loop( 2, ( { i }: { i: N; } ) => {
			const probe = h.mul( 2 ).mul( float( i ).add( 1 ) );
			const weight = i.equal( 0 ).select( 1, 0.5 );

			occlusion.addAssign( clamp( probe.sub( nodes.World( p.add( n.mul( probe ) ), mask ) ).div( probe ), 0, 1 ).mul( weight ) );
		} );
		return float( 1 ).sub( occlusion.div( 1.5 ) );
	} )();
	// the soft shadow: penumbra by the closest miss along a ray to the sun
	const soft = Fn( () => {
		const l = lighting.SunDirection.negate();
		const light = float( 1 ).toVar();

		If( dot( n, l ).greaterThan( 0 ), () => {
			const t = h.toVar();
			const start = p.add( n.mul( h ) );
			const far = length( nodes.BoundsSize );

			Loop( 32, () => {
				const d = nodes.World( start.add( l.mul( t ) ), mask );

				If( d.lessThan( nodes.Range.mul( 0.9 ) ), () => {
					light.assign( min( light, d.mul( 8 ).div( t ) ) );
				} );
				t.addAssign( clamp( d, h.mul( 0.5 ), nodes.Range ) );
				If( light.lessThan( 0.01 ).or( t.greaterThan( far ) ), () => {
					Break();
				} );
			} );
			light.assign( clamp( light, 0, 1 ) );
		} );
		return light.mul( light ).mul( float( 3 ).sub( light.mul( 2 ) ) );
	} )();
	// the colour: the nearest texel's materials, then the edits' where they show
	const albedo = Fn( () => {
		const q = p.sub( n.mul( h.mul( 0.5 ) ) );
		const texel = nodes.VolumeMaterial( q );
		const color = mix(
			lighting.Palette.element( int( texel.x ).bitAnd( 7 ) ).xyz,
			lighting.Palette.element( int( texel.y ).bitAnd( 7 ) ).xyz,
			texel.z,
		).toVar();

		nodes.EditColors( q, mask, lighting.Palette, color );
		return color;
	} )().toVar( "cseAlbedo" );
	const points = Fn( () => {
		const sum = vec3( 0 ).toVar();

		Loop( MaxPointLights, ( { i }: { i: N; } ) => {
			If( float( i ).greaterThanEqual( lighting.PointCount ), () => {
				Break();
			} );
			const place = lighting.Points.element( i.mul( 2 ) );
			const towards = place.xyz.sub( p );
			const distance = length( towards );
			const fade = max( 0, float( 1 ).sub( distance.div( place.w ) ) );

			sum.addAssign( lighting.Points.element( i.mul( 2 ).add( 1 ) ).xyz.mul( max( dot( n, towards.div( max( distance, 1e-6 ) ) ), 0 ) ).mul( fade ) );
		} );
		return sum;
	} );

	// drawn where the march hit (and, for a hull, the edits change the
	// world) - all the shadow maps need of it, with the depth
	const hit = march.y.greaterThan( 0.5 );

	material.maskNode = options.Threshold === null
		? hit
		: hit.and( abs( march.z.sub( nodes.Volume( p ) ) ).greaterThanEqual( options.Threshold ) );
	// the soft shadow and the occlusion: from the light buffer where there is
	// one (as far along the ray as a few of its texels are wide), else
	// marched here
	// (lighting is the frame's alone: the shadow maps take only the mask and
	// the depth)
	const buffered = light
		? LightFrom( light, march.x, march.x.mul( PixelAngle() ).mul( 4 )
			.add( h ) )
			.toVar( "cseLight" )
		: vec2( soft, ao );
	const softShadow = buffered.x;

	material.Albedo = albedo;
	material.normalNode = transformDirection( n, cameraViewMatrix );
	material.aoNode = buffered.y;
	material.receivedShadowPositionNode = p;
	material.receivedShadowNode = Fn( ( [ shadow ]: N[] ) => shadow.mul( softShadow ) );
	const sun = options.MarchedSun
		? lighting.SunColor.mul( max( dot( n, lighting.SunDirection.negate() ), 0 ) ).mul( softShadow )
		: vec3( 0 );

	material.emissiveNode = albedo.mul( points().add( sun ) );
	// what the light buffer's pass writes (LightMaterial)
	Object.assign( material, { Soft: soft, Ao: ao, Distance: march.x } );
	if ( options.Lights ) {
		material.lightsNode = lights( options.Lights );
	}
	const viewZ = cameraViewMatrix.mul( vec4( p, 1 ) ).z;

	// the sun's shadow maps take it too (their camera orthographic)
	material.depthNode = Orthographic().select(
		viewZToOrthographicDepth( viewZ, cameraNear, cameraFar ),
		viewZToPerspectiveDepth( viewZ, cameraNear, cameraFar ),
	);
	return material;
}

/**
 * The dynamic edits over the mesh tier on CSRender: a ray-marched hull
 * around each bounded edit draws the world as the edits change it (the
 * chunks are cut there, CsSdfCarve). The hulls are instances of one mesh,
 * each carrying its sphere and the edits it marches; without a volume there
 * is nothing to march, and they stay hidden.
 */
export class CsSdfProxies {
	public readonly Material: MeshLambertNodeMaterial;

	public readonly Mesh: InstancedMesh;

	private readonly _spheres: InstancedBufferAttribute;

	private readonly _masks: InstancedBufferAttribute;

	private _version = -1;

	private _hadVolume = false;

	/** Additive edits, as splats. The march stays off: a cut is the chunk. */
	public readonly Points = new CsSdfPointCloud( this._scene );

	public constructor(
		private readonly _scene: Scene,
		private readonly _nodes: SdfNodes,
		lighting: SdfLighting,
		private readonly _capacity = 16,
		/** What lights them (MarchOptions.Lights). */
		lights?: Light[],
		/** MarchOptions.MarchedSun. */
		marchedSun = false,
	) {
		const geometry = new IcosahedronGeometry( 1, 1 );

		this._spheres = new InstancedBufferAttribute( new Float32Array( _capacity * 4 ), 4 );
		this._masks = new InstancedBufferAttribute( new Float32Array( _capacity ), 1 );
		geometry.setAttribute( "proxySphere", this._spheres );
		geometry.setAttribute( "proxyMask", this._masks );
		this.Material = MarchMaterial( _nodes, lighting, {
			Sphere: attribute( "proxySphere", "vec4" ),
			Mask: int( attribute( "proxyMask", "float" ).add( 0.5 ) ),
			Threshold: _nodes.CarveThreshold,
			Steps: HullSteps,
			Relaxation: 1,
			...lights ? { Lights: lights } : {},
			MarchedSun: marchedSun,
		} );
		this.Mesh = new InstancedMesh( geometry, this.Material, _capacity );
		this.Mesh.userData["cseBody"] = false;
		// its instances are anywhere: never culled as a whole
		this.Mesh.frustumCulled = true;
		// The march writes depth. Casting would run those steps again in every
		// sun cascade (the dynamic-scene hitch). The edited chunks already
		// sit in the shadow map; the hull only receives that shadow.
		this.Mesh.castShadow = false;
		this.Mesh.receiveShadow = true;
		this.Mesh.count = 0;
		_scene.add( this.Mesh );
	}

	/** Hulls shown now. */
	public get Count(): number {
		return this.Mesh.count;
	}

	/** A hull around every bounded dynamic edit (before every frame). */
	public Update(): void {
		const hasVolume = this._nodes.HasVolume;
		const version = this._nodes.Dynamic.Version;

		if ( version === this._version && hasVolume === this._hadVolume ) {
			return;
		}
		this._version = version;
		this._hadVolume = hasVolume;
		const edits = hasVolume ? this._nodes.Dynamic.Edits : [];

		// Adds are splats. A cut is the chunk shader. Neither pays the march.
		this.Points.Clear();
		this.Mesh.count = 0;
		this.Mesh.visible = false;
		for ( let i = 0; i < edits.length; i++ ) {
			const edit = edits[i]!;

			if ( edit.Op !== SdfOp.Union && edit.Op !== SdfOp.SmoothUnion ) {
				continue;
			}
			const radius = ShapeRadius( edit.Shape, edit.Params ) * edit.Scale;

			if ( !( radius > 0 ) ) {
				continue;
			}
			const ao = new Float32Array( ShellPoints ).fill( 1 );

			this.Points.SetBuffer(
				`edit-${ i }`,
				Shell(
					edit.Position[0],
					edit.Position[1],
					edit.Position[2],
					radius,
				),
				ao,
			);
		}
	}

	public Dispose(): void {
		this._scene.remove( this.Mesh );
		this.Mesh.geometry.dispose();
		this.Mesh.dispose();
		this.Material.dispose();
		this.Points.Dispose();
	}
}

/**
 * The edits a hull marches: every one whose reach meets its own (itself
 * among them), and every intersection (it reaches everywhere).
 */
export function MaskOf( reach: Aabb, reaches: readonly ( Aabb | null )[] ): number {
	let mask = 0;

	reaches.forEach( ( other, i ) => {
		if ( !other || other[0]! <= reach[3]! && other[3]! >= reach[0]!
			&& other[1]! <= reach[4]! && other[4]! >= reach[1]!
			&& other[2]! <= reach[5]! && other[5]! >= reach[2]! ) {
			mask |= 1 << i;
		}
	} );
	return mask;
}

/** Steps a cone takes at most. */
const ConeSteps = 64;

/**
 * Cone marching (sdf-design.md 20.1), drawn into a target of coarse tiles
 * before the frame: a texel marches one cone around all the rays of its
 * tile - r(t) = t * spread - on while the empty sphere round its axis holds
 * the cone ahead, until a surface comes nearer than its radius; it keeps
 * how far it got (1e6: past the end, nothing met), its depth the nearest of
 * the draws in a texel. The frame's rays start there: the empty space before
 * a surface crossed once a tile.
 */
export function ConeMaterial( nodes: SdfNodes, sphere: N, spread: N ): MeshBasicNodeMaterial {
	const material = new MeshBasicNodeMaterial();
	const ro = cameraPosition;
	const rd = normalize( positionWorld.sub( cameraPosition ) );
	const stop = Fn( () => {
		const span = Span( nodes, ro, rd, sphere );
		const t = span.start.toVar();
		const touched = bool( false ).toVar();
		const near = nodes.Spacing().mul( 0.05 );

		If( span.ok, () => {
			Loop( ConeSteps, () => {
				// nothing finer than the cone is wide here (a formula's)
				const free = nodes.World( ro.add( rd.mul( t ) ), int( AllEdits ), t.mul( spread ) ).mul( 0.9 )
					.sub( t.mul( spread ) );

				If( free.lessThan( near ), () => {
					touched.assign( true );
					Break();
				} );
				t.addAssign( free.div( spread.add( 1 ) ) );
				If( t.greaterThan( span.far ), () => {
					Break();
				} );
			} );
		} );
		return touched.or( t.lessThanEqual( span.far ).and( span.ok ) ).select( t, 1e6 );
	} )().toVar( "cseConeStop" );

	material.colorNode = vec4( stop, 0, 0, 1 );
	material.depthNode = stop.div( stop.add( 1 ) );
	return material;
}

/**
 * The light buffer's pass (LightBuffer): the march to the surface, and
 * there the soft shadow, the occlusion and how far along the ray -
 * written, not lit.
 */
export function LightMaterial( nodes: SdfNodes, lighting: SdfLighting, options: MarchOptions ): MeshBasicNodeMaterial {
	const lit = MarchMaterial( nodes, lighting, { ...options, Light: null } ) as MeshLambertNodeMaterial & {
		Soft: N;
		Ao: N;
		Distance: N;
	};
	const material = new MeshBasicNodeMaterial();

	material.side = lit.side;
	material.maskNode = lit.maskNode;
	material.depthNode = lit.depthNode;
	material.colorNode = vec4( lit.Soft, lit.Ao, lit.Distance, 1 );
	lit.dispose();
	return material;
}

/** A sphere of points around an added edit. */
function Shell( x: number, y: number, z: number, radius: number ): Float32Array {
	const out = new Float32Array( ShellPoints * 3 );
	const turn = Math.PI * ( 3 - Math.sqrt( 5 ) );

	for ( let i = 0; i < ShellPoints; i++ ) {
		const height = 1 - ( i / ( ShellPoints - 1 ) ) * 2;
		const ring = Math.sqrt( 1 - height * height );
		const angle = turn * i;

		out[i * 3] = x + Math.cos( angle ) * ring * radius;
		out[i * 3 + 1] = y + height * radius;
		out[i * 3 + 2] = z + Math.sin( angle ) * ring * radius;
	}
	return out;
}
