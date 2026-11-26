// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// GLSL ES 1.00 (WebGL1) from three.js's node system: its GLSL ES 3.00
// builder, with what WebGL1 lacks written the WebGL1 way - attributes and
// varyings, gl_FragColor / gl_FragData, texture2D and textureCube (and their
// EXT_shader_texture_lod forms), uniform blocks as vec4 arrays (Ubo.ts),
// unsigned types as signed ones, a few functions written out. What can't be
// written so (integer textures, texelFetch, bit casts...) is refused.

// eslint-disable-next-line @cse/max-len -- a module path
import GLSLNodeBuilder from "three/src/renderers/webgl-fallback/nodes/GLSLNodeBuilder.js";
import { Gl1Unsupported } from "./Gl2On1";
import { UboArrayName, UboMarker } from "./Ubo";

type Stage = "vertex" | "fragment" | "compute";

/** A uniform of a group, as three.js keeps it. */
interface GroupUniform {
	name: string;
	boundary: number;
	itemSize: number;
	getType(): string;
}

/** The part of three.js's GLSL builder this one changes. */
interface Glsl3Builder {
	uniformGroups: Record<string, { uniforms: GroupUniform[]; } | undefined>;
	renderer: {
		backend: { extensions?: { has( name: string ): boolean; }; };
	};
	shaderStage: Stage;
	getVectorType( type: string ): string;
	getAttributes( stage: Stage ): string;
	getVaryings( stage: Stage ): string;
	getStructs( stage: Stage ): string;
	getUniforms( stage: Stage ): string;
	getDrawIndex(): string;
	getAttribute( name: string, type: string ): { name: string; };
	_getGLSLVertexCode( data: unknown ): string;
	_getGLSLFragmentCode( data: unknown ): string;
}

const Glsl3 = GLSLNodeBuilder as unknown as new (
	object: unknown,
	renderer: unknown,
) => Glsl3Builder;

/** What a texture read for its texels is (the part this builder needs). */
interface DataTexture {
	image: { width: number; height: number; };
	type: number;
	isDepthTexture?: boolean;
}

/** three.js's FloatType and HalfFloatType. */
const FloatTypes = new Map( [
	[ 1015, "OES_texture_float" ],
	[ 1016, "OES_texture_half_float" ],
] );

/** three.js's chunk: a uniform never straddles 16 bytes it could fit in. */
const Chunk = 16;

/**
 * The offsets (in floats) of a group's uniforms and its length (in vec4):
 * three.js's own layout (UniformsGroup.byteLength, MIT), so the vec4 array
 * holds what its buffer does.
 */
export function GroupLayout( uniforms: readonly GroupUniform[] ): {
	Offsets: number[];
	Vec4s: number;
} {
	const offsets: number[] = [];
	let offset = 0;

	for ( const uniform of uniforms ) {
		const size = uniform.itemSize * 4;
		const chunkOffset = offset % Chunk;
		const padding = chunkOffset % uniform.boundary;
		const start = chunkOffset + padding;

		offset += padding;
		if ( start !== 0 && Chunk - start < size ) {
			offset += Chunk - start;
		}
		offsets.push( offset / 4 );
		offset += size;
	}
	return { Offsets: offsets, Vec4s: Math.ceil( offset / Chunk ) };
}

const Swizzle = "xyzw";

/** The vec4-array expression a uniform of a type at a float offset reads. */
export function UboMember(
	array: string,
	offset: number,
	type: string,
): string {
	const v = offset >> 2;
	const c = offset & 3;
	const At = ( i: number ): string => `${ array }[ ${ v + i } ]`;
	const Part = ( i: number, n: number, from = 0 ): string => (
		`${ At( i ) }.${ Swizzle.slice( from, from + n ) }`
	);
	const scalar = /^(?:float|int|uint|bool)$/u.exec( type );
	const vector = /^([iub]?)vec([234])$/u.exec( type );

	if ( scalar ) {
		const value = Part( 0, 1, c );

		return type === "float"
			? value
			: `${ type === "bool" ? "bool" : "int" }( ${ value } )`;
	}
	if ( vector ) {
		const n = Number( vector[2] );
		const value = n === 4 ? At( 0 ) : Part( 0, n, c );
		const kind = vector[1] === "b" ? "bvec" : vector[1] ? "ivec" : "";

		return kind ? `${ kind }${ n }( ${ value } )` : value;
	}
	switch ( type ) {
		case "mat2":
			return c === 0
				? `mat2( ${ Part( 0, 2 ) }, ${ Part( 0, 2, 2 ) } )`
				: `mat2( ${ Part( 0, 2, 2 ) }, ${ Part( 1, 2 ) } )`;
		case "mat3":
			return `mat3( ${ [ 0, 1, 2 ].map( ( i ) => Part( i, 3 ) )
				.join( ", " ) } )`;
		case "mat4":
			return `mat4( ${ [ 0, 1, 2, 3 ].map( At ).join( ", " ) } )`;
		default:
			throw new Gl1Unsupported( `uniforms of type ${ type }` );
	}
}

/* eslint-disable @cse/max-len -- GLSL, and the patterns that find it */
const Polyfills: readonly ( readonly [ RegExp, string ] )[] = [
	[ /\bround\s*\(/u, "#define round( x ) floor( ( x ) + 0.5 )" ],
	[ /\btrunc\s*\(/u, "#define trunc( x ) ( sign( x ) * floor( abs( x ) ) )" ],
	[ /\bisnan\s*\(/u, "#define isnan( x ) ( ( x ) != ( x ) )" ],
	[ /\btranspose\s*\(/u, `mat3 transpose( mat3 m ) {
	return mat3( m[ 0 ].x, m[ 1 ].x, m[ 2 ].x, m[ 0 ].y, m[ 1 ].y, m[ 2 ].y, m[ 0 ].z, m[ 1 ].z, m[ 2 ].z );
}
mat4 transpose( mat4 m ) {
	return mat4( m[ 0 ].x, m[ 1 ].x, m[ 2 ].x, m[ 3 ].x, m[ 0 ].y, m[ 1 ].y, m[ 2 ].y, m[ 3 ].y,
		m[ 0 ].z, m[ 1 ].z, m[ 2 ].z, m[ 3 ].z, m[ 0 ].w, m[ 1 ].w, m[ 2 ].w, m[ 3 ].w );
}` ],
	[ /\binverse\s*\(/u, `mat3 inverse( mat3 m ) {
	vec3 a = m[ 0 ], b = m[ 1 ], c = m[ 2 ];
	vec3 x = cross( b, c ), y = cross( c, a ), z = cross( a, b );
	return mat3( x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z ) / dot( a, x );
}` ],
];

/** What WebGL1 has no way to write. */
const Refused: readonly ( readonly [ RegExp, string ] )[] = [
	[
		/\b(?:texelFetch|textureSize|textureOffset|textureLodOffset|textureGather)\w*\s*\(/u,
		"texelFetch, textureSize and offset sampling",
	],
	[
		/\b(?:float|int|uint)BitsTo\w+\s*\(|\b(?:un)?pack\w+2x16\s*\(/u,
		"bit casts and packing",
	],
	[
		/\b(?:sampler3D|sampler2DArray|\w*Shadow|[iu]sampler\w+)\b/u,
		"3D, array, shadow and integer textures",
	],
];

/* eslint-enable @cse/max-len */

const Glsl3Precisions =
	/precision highp float;[\s\S]*?precision highp samplerCubeShadow;/u;

/** The text from `at` to the bracket that closes the one before it. */
function Balanced( code: string, at: number ): [ string, number ] {
	let depth = 1;

	for ( let i = at; i < code.length; i++ ) {
		const c = code[i]!;

		depth += c === "(" || c === "[" ? 1 : c === ")" || c === "]" ? -1 : 0;
		if ( depth === 0 ) {
			return [ code.slice( at, i ), i ];
		}
	}
	throw new Gl1Unsupported( "unbalanced brackets" );
}

/** A list's items: split at its commas, not at those of what it holds. */
function Items( list: string ): string[] {
	const items: string[] = [];
	let depth = 0;
	let from = 0;

	for ( let i = 0; i < list.length; i++ ) {
		const c = list[i]!;

		depth += c === "(" || c === "[" ? 1 : c === ")" || c === "]" ? -1 : 0;
		if ( c === "," && depth === 0 ) {
			items.push( list.slice( from, i ).trim() );
			from = i + 1;
		}
	}
	return [ ...items, list.slice( from ).trim() ];
}

/**
 * GLSL ES 3.00's `type[ n ]( a, b, c )[ i ]` - a constant array read at an
 * index - as GLSL ES 1.00 can say it (no array constructors): a choice by the
 * index, `( i == 0 ? a : ( i == 1 ? b : c ) )`.
 */
export function ArrayReads( code: string ): string {
	const start = /\b\w+\[ ?\d+ ?\]\(/gu;
	let out = "";
	let from = 0;

	for ( let match = start.exec( code ); match; match = start.exec( code ) ) {
		const [ list, close ] = Balanced( code, match.index + match[0].length );
		const open = code.slice( close + 1 ).search( /\S/u ) + close + 1;

		if ( code[open] !== "[" ) {
			throw new Gl1Unsupported( "array constructors" );
		}
		const [ index, end ] = Balanced( code, open + 1 );
		const at = `( ${ index.trim() } )`;
		const items = Items( list );
		const choice = items.slice( 0, -1 ).reduceRight(
			( rest, item, i ) => (
				`( ${ at } == ${ i } ? ${ item } : ${ rest } )`
			),
			items.at( -1 )!,
		);

		out += code.slice( from, match.index ) + choice;
		from = end + 1;
		start.lastIndex = from;
	}
	return out + code.slice( from );
}

/** GLSL ES 3.00 from three.js's builder, as GLSL ES 1.00. */
export class Glsl1NodeBuilder extends Glsl3 {
	/** The fragment shader's outputs beyond the first (WEBGL_draw_buffers). */
	private _drawBuffers = false;

	public override getAttributes( stage: Stage ): string {
		return super.getAttributes( stage ).replace(
			/^layout\( location = \d+ \) in (\w+) (\w+);$/gmu,
			( _, type: string, name: string ) => {
				if ( /^[iu]/u.test( type ) ) {
					throw new Gl1Unsupported( "integer attributes" );
				}
				return `attribute ${ type } ${ name };`;
			},
		);
	}

	public override getVaryings( stage: Stage ): string {
		return super.getVaryings( stage ).replace(
			// eslint-disable-next-line @cse/max-len -- a pattern
			/^(?:(?:flat|smooth|noperspective|centroid)\s+)*(?:out|in)\s+(\w+) (\w+);$/gmu,
			( _, type: string, name: string ) => {
				if ( /^[iu]|int/u.test( type ) ) {
					throw new Gl1Unsupported( "integer varyings" );
				}
				return `varying ${ type } ${ name };`;
			},
		);
	}

	/**
	 * A uniform array (three.js's NodeBuffer block, its elements padded to
	 * vec4): a vec4 array uploaded as a block is (Ubo.ts).
	 */
	public override getUniforms( stage: Stage ): string {
		return super.getUniforms( stage ).replace(
			// eslint-disable-next-line @cse/max-len -- a pattern
			/^uniform (?:\w+ )?(NodeBuffer_\w+) \{\n\t(\w+) (\w+)\[(\d*)\];\n\};$/gmu,
			( _, block: string, type: string, name: string, count: string ) => {
				if ( type !== "vec4" || !count ) {
					throw new Gl1Unsupported( `uniform arrays of ${ type }` );
				}
				const array = UboArrayName( block );

				return [
					UboMarker(
						{
							Name: block,
							Vec4s: Number( count ),
							Ints: [],
							Uints: [],
						},
					),
					`uniform vec4 ${ array }[ ${ count } ];`,
					`#define ${ name } ${ array }`,
				].join( "\n" );
			},
		);
	}

	public override getStructs( stage: Stage ): string {
		return super.getStructs( stage ).replace(
			/^layout\( location = (\d+) \) out (\w+) (\w+);$/gmu,
			( _, location: string, type: string, name: string ) => {
				if ( type !== "vec4" ) {
					throw new Gl1Unsupported( `${ type } outputs` );
				}
				if ( name === "fragColor" ) {
					return "#define fragColor gl_FragColor";
				}
				this._drawBuffers = true;
				return `#define ${ name } gl_FragData[ ${ location } ]`;
			},
		);
	}

	/**
	 * GLSL ES 1.00 has no gl_VertexID: the vertex's index as an attribute,
	 * where the geometry has one (three.js's full-screen triangle does: CSE).
	 */
	public getVertexIndex(): string {
		return `int( ${ this.getAttribute( "cse_vertexIndex", "float" ).name } `
			+ ")";
	}

	public getInstanceIndex(): string {
		throw new Gl1Unsupported( "the instance index" );
	}

	/** A BatchedMesh's draw: a uniform per draw (no WEBGL_multi_draw here). */
	public override getDrawIndex(): string {
		return super.getDrawIndex();
	}

	/**
	 * A texel by its coordinates (bone and batch matrices): no texelFetch in
	 * GLSL ES 1.00 - the texel's centre sampled, the texture's size as it is
	 * when the shader is built (three.js rebuilds it when the size changes).
	 */
	public generateTextureLoad(
		texture: DataTexture | null,
		property: string,
		uv: string,
		level: string | null,
		depth: string | null,
		offset: string | null,
	): string {
		const { width, height } = this.DataInternal( texture, depth, offset );
		const at =
			`( vec2( ${ uv } ) + 0.5 ) / vec2( ${ width }.0, ${ height }.0 )`;
		const read = level === null || level === "0"
			? `texture( ${ property }, ${ at } )`
			: `textureLod( ${ property }, ${ at }, float( ${ level } ) )`;

		return texture!.isDepthTexture ? `${ read }.x` : read;
	}

	/** A texture's size: as it is when the shader is built. */
	public generateTextureSize(
		texture: DataTexture | null,
		_: string,
		level: string,
	): string {
		const { width, height } = this.DataInternal( texture, null, null );

		if ( level !== "0" ) {
			throw new Gl1Unsupported( "the size of a mip level" );
		}
		return `ivec2( ${ width }, ${ height } )`;
	}

	/**
	 * No room for uniform buffers: an InstancedMesh's matrices and colours
	 * then come as instanced attributes (no instance index needed).
	 */
	public getUniformBufferLimit(): number {
		return 0;
	}

	/**
	 * A texture read texel by texel: 2D, its texels as WebGL1 can keep them.
	 */
	private DataInternal(
		texture: DataTexture | null,
		depth: string | null,
		offset: string | null,
	): { width: number; height: number; } {
		if ( !texture || depth || offset ) {
			throw new Gl1Unsupported(
				"reading array textures and offset texels",
			);
		}
		const extension = FloatTypes.get( texture.type );

		if ( extension
			&& this.renderer.backend.extensions?.has( extension ) === false ) {
			throw new Gl1Unsupported( `float data textures (${ extension })` );
		}
		return texture.image;
	}

	/** A uniform group: a vec4 array, a name for each of its uniforms. */
	public _getGLSLUniformStruct( name: string ): string {
		const uniforms = this.uniformGroups[name]!.uniforms;
		const { Offsets, Vec4s } = GroupLayout( uniforms );
		const array = UboArrayName( name );
		const ints: number[] = [];
		const uints: number[] = [];
		const defines = uniforms.map( ( uniform, i ) => {
			const type = this.getVectorType( uniform.getType() );
			const integer = /^(?:(int|ivec)|(uint|uvec))(\d?)/u.exec( type );

			if ( integer ) {
				const list = integer[1] ? ints : uints;

				for ( let k = 0; k < Number( integer[3] || 1 ); k++ ) {
					list.push( Offsets[i]! + k );
				}
			}
			const member = UboMember( array, Offsets[i]!, type );

			return `#define ${ uniform.name } ${ member }`;
		} );

		return [
			"",
			UboMarker( { Name: name, Vec4s, Ints: ints, Uints: uints } ),
			`uniform vec4 ${ array }[ ${ Vec4s } ];`,
			...defines,
		].join( "\n" );
	}

	public override _getGLSLVertexCode( data: unknown ): string {
		return this.Glsl100Internal( super._getGLSLVertexCode( data ), "vertex" );
	}

	public override _getGLSLFragmentCode( data: unknown ): string {
		return this.Glsl100Internal( super._getGLSLFragmentCode( data ), "fragment" );
	}

	/** A whole GLSL ES 3.00 shader as GLSL ES 1.00. */
	private Glsl100Internal( glsl3: string, stage: Stage ): string {
		const fragment = stage === "fragment";
		const extensions = new Set<string>();
		const cubes = new Set(
			[
				...glsl3.matchAll( /^uniform (?:\w+ )?samplerCube (\w+);$/gmu ),
			].map( ( m ) => m[1]! ),
		);
		// (the precisions name every sampler type: out before the checks)
		let code = glsl3
			.replace( /^#version 300 es\n/u, "" )
			.replace( Glsl3Precisions, "// cse-precision" );

		for ( const [ pattern, what ] of Refused ) {
			if ( pattern.test( code ) ) {
				throw new Gl1Unsupported( what );
			}
		}
		const Sampler = ( name: string ): string => cubes.has( name )
			? "textureCube"
			: "texture2D";
		const Extension = ( name: string, extension: string ): void => {
			if ( this.renderer.backend.extensions?.has(
				extension,
			) === false ) {
				throw new Gl1Unsupported( `${ name } (${ extension })` );
			}
			// (WEBGL_draw_buffers is GL_EXT_draw_buffers in GLSL)
			extensions.add( `GL_${ extension.replace( /^WEBGL_/u, "EXT_" ) }` );
		};

		code = ArrayReads( code )
			.replace( /\buint\b/gu, "int" )
			.replace( /\buvec([234])\b/gu, "ivec$1" )
			.replace( /\b(\d+)u\b/gu, "$1" )
			.replace(
				/\btexture\(\s*(\w+)/gu,
				( _, name: string ) => `${ Sampler( name ) }( ${ name }`,
			)
			.replace(
				/\btexture(Lod|Grad)\(\s*(\w+)/gu,
				( _, kind: string, name: string ) => {
					if ( !fragment ) {
						if ( kind === "Grad" ) {
							throw new Gl1Unsupported(
								"gradient sampling in a vertex shader",
							);
						}
						return `${ Sampler( name ) }Lod( ${ name }`;
					}
					Extension(
						"sampling a mip level",
						"EXT_shader_texture_lod",
					);
					return `${ Sampler( name ) }${ kind }EXT( ${ name }`;
				},
			);
		const derivatives = fragment
			&& /\b(?:dFdx|dFdy|fwidth)\s*\(/u.test( code );
		// without them: zero (Standard: the surface's roughness alone, not
		// the geometry's added)
		const flat = derivatives && this.renderer.backend.extensions?.has(
			"OES_standard_derivatives",
		) === false;

		if ( derivatives && !flat ) {
			Extension( "derivatives", "OES_standard_derivatives" );
		}
		if ( /\bgl_FragDepth\b/u.test( code ) ) {
			Extension( "writing depth", "EXT_frag_depth" );
			code = code.replace( /\bgl_FragDepth\b/gu, "gl_FragDepthEXT" );
		}
		if ( fragment && this._drawBuffers ) {
			Extension( "several outputs", "WEBGL_draw_buffers" );
		}
		const polyfills = Polyfills
			.filter( ( [ pattern ] ) => pattern.test( code ) )
			.map( ( [ , text ] ) => text );

		if ( flat ) {
			polyfills.push(
				"#define dFdx( x ) ( ( x ) * 0.0 )",
				"#define dFdy( x ) ( ( x ) * 0.0 )",
				"#define fwidth( x ) ( ( x ) * 0.0 )",
			);
		}
		const precision = fragment
			? [
				"#ifdef GL_FRAGMENT_PRECISION_HIGH",
				"precision highp float;",
				"precision highp int;",
				"#else",
				"precision mediump float;",
				"precision mediump int;",
				"#endif",
			]
			: [ "precision highp float;", "precision highp int;" ];

		code = code.replace(
			"// cse-precision",
			() => [ ...precision, ...polyfills ].join( "\n" ),
		);
		return [
			...[ ...extensions ].map( ( e ) => `#extension ${ e } : enable` ),
			code,
		].join( "\n" );
	}
}
