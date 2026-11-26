// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// A WebGL 1.0 context dressed as a WebGL 2.0 one, for three.js's WebGL2
// backend: what WebGL1 has as an extension is taken from it under its WebGL2
// name, as Babylon.js does (thinEngine.pure.ts, Apache-2.0: the extensions
// bound to the context, the unsized formats, HALF_FLOAT_OES); the rest is
// emulated - uniform blocks (see Ubo.ts), vertex array objects, clearBuffer,
// texStorage, fences - or refused with an error that says what is missing.

import { Gl2Constants } from "./Gl2Constants";
import { UboArrayName, UboLayouts, type UboLayout } from "./Ubo";

type Gl1 = WebGLRenderingContext;
type Fn = ( ...args: never[] ) => unknown;

/** WebGL1 constants used here (their values: the WebGL 1.0 specification). */
const GL = {
	ARRAY_BUFFER: 0x8892,
	ELEMENT_ARRAY_BUFFER: 0x8893,
	FRAMEBUFFER: 0x8D40,
	RENDERBUFFER: 0x8D41,
	VERTEX_SHADER: 0x8B31,
	COLOR_BUFFER_BIT: 0x4000,
	DEPTH_BUFFER_BIT: 0x0100,
	STENCIL_BUFFER_BIT: 0x0400,
	COLOR: 0x1800,
	DEPTH: 0x1801,
	STENCIL: 0x1802,
	BACK: 0x0405,
	NONE: 0,
	COLOR_ATTACHMENT0: 0x8CE0,
	TEXTURE0: 0x84C0,
	TEXTURE_2D: 0x0DE1,
	TEXTURE_CUBE_MAP: 0x8513,
	TEXTURE_CUBE_MAP_POSITIVE_X: 0x8515,
	TEXTURE_MIN_FILTER: 0x2801,
	TEXTURE_WRAP_S: 0x2802,
	TEXTURE_WRAP_T: 0x2803,
	NEAREST: 0x2600,
	LINEAR: 0x2601,
	NEAREST_MIPMAP_NEAREST: 0x2700,
	LINEAR_MIPMAP_NEAREST: 0x2701,
	NEAREST_MIPMAP_LINEAR: 0x2702,
	LINEAR_MIPMAP_LINEAR: 0x2703,
	CLAMP_TO_EDGE: 0x812F,
	RGBA: 0x1908,
	RGB: 0x1907,
	LUMINANCE: 0x1909,
	DEPTH_COMPONENT: 0x1902,
	DEPTH_STENCIL: 0x84F9,
	DEPTH_COMPONENT16: 0x81A5,
	RGBA4: 0x8056,
	RGBA8: 0x8058,
	RGB8: 0x8051,
	UNSIGNED_BYTE: 0x1401,
	UNSIGNED_SHORT: 0x1403,
	UNSIGNED_INT: 0x1405,
	FLOAT: 0x1406,
	HALF_FLOAT_OES: 0x8D61,
	SRGB_ALPHA_EXT: 0x8C42,
	MAX_VERTEX_UNIFORM_VECTORS: 0x8DFB,
	MAX_DRAW_BUFFERS_WEBGL: 0x8824,
	MAX_COLOR_ATTACHMENTS_WEBGL: 0x8CDF,
} as const;

const GL2 = Gl2Constants;

/** What shaders can ask for with #extension. */
const ShaderExtensions = [
	"OES_standard_derivatives",
	"EXT_shader_texture_lod",
	"EXT_frag_depth",
];

/**
 * Extensions never shown: three.js would draw through them, past the uniforms.
 */
const NeverShown = new Set( [ "WEBGL_multi_draw" ] );

export interface Gl2On1Options {
	/**
	 * Extensions to act as if the browser lacked: "all" leaves bare WebGL 1.0
	 * (the fallbacks are tested so; `?gl1ext=none`).
	 */
	Hide?: "all" | readonly string[];
}

/** What the WebGL1 context can do (the renderer picks its buffers by it). */
export interface Gl1Caps {
	/** Half-float textures that can be drawn into. */
	HalfFloatTarget: boolean;
	/** Vertex array objects from the GPU (else emulated). */
	VertexArrays: boolean;
	Instancing: boolean;
	DrawBuffers: boolean;
	UintIndices: boolean;
	Srgb: boolean;
}

interface Storage {
	Bytes: Uint8Array;
	Floats: Float32Array;
	Ints: Int32Array;
	Uints: Uint32Array;
	Version: number;
}

interface Block extends UboLayout {
	Binding: number;
	Location: WebGLUniformLocation | null;
	Uploaded: Storage | null;
	Version: number;
	Scratch: Float32Array;
}

interface ProgramInfo {
	Shaders: WebGLShader[];
	Blocks: Block[];
}

interface Attrib {
	Enabled: boolean;
	Buffer: WebGLBuffer | null;
	Size: number;
	Type: number;
	Normalized: boolean;
	Stride: number;
	Offset: number;
	Divisor: number;
}

interface VertexArray {
	Attribs: Map<number, Attrib>;
	Elements: WebGLBuffer | null;
}

interface TextureInfo {
	Width: number;
	Height: number;
	/** The WebGL1 format it was made with (uploads into it use the same). */
	Format: number;
	/** RG data, kept as RGBA: two channels become four. */
	Rg: boolean;
	/** The parameters asked for (a texture not a power of two gets less). */
	Params: Map<number, number>;
	/**
	 * Depth without WEBGL_depth_texture: a renderbuffer where it is attached.
	 */
	Depth?: WebGLRenderbuffer | null;
}

/** A sized WebGL2 format: the WebGL1 format and type it is made of. */
const Sized = new Map<number, readonly [ number, number | null ]>( [
	[ GL.RGBA8, [ GL.RGBA, GL.UNSIGNED_BYTE ] ],
	[ GL.RGB8, [ GL.RGB, GL.UNSIGNED_BYTE ] ],
	[ GL2.SRGB8_ALPHA8, [ GL.SRGB_ALPHA_EXT, GL.UNSIGNED_BYTE ] ],
	[ GL2.RGBA16F, [ GL.RGBA, GL.HALF_FLOAT_OES ] ],
	[ GL2.RGBA32F, [ GL.RGBA, GL.FLOAT ] ],
	[ GL2.RGB16F, [ GL.RGB, GL.HALF_FLOAT_OES ] ],
	[ GL2.RGB32F, [ GL.RGB, GL.FLOAT ] ],
	[ GL2.R8, [ GL.LUMINANCE, GL.UNSIGNED_BYTE ] ],
	[ GL2.R16F, [ GL.LUMINANCE, GL.HALF_FLOAT_OES ] ],
	[ GL2.R32F, [ GL.LUMINANCE, GL.FLOAT ] ],
	[ GL2.RG8, [ GL.RGBA, GL.UNSIGNED_BYTE ] ],
	[ GL2.RG16F, [ GL.RGBA, GL.HALF_FLOAT_OES ] ],
	[ GL2.RG32F, [ GL.RGBA, GL.FLOAT ] ],
	[ GL.DEPTH_COMPONENT16, [ GL.DEPTH_COMPONENT, GL.UNSIGNED_SHORT ] ],
	[ GL2.DEPTH_COMPONENT24, [ GL.DEPTH_COMPONENT, GL.UNSIGNED_INT ] ],
	[ GL2.DEPTH_COMPONENT32F, [ GL.DEPTH_COMPONENT, GL.UNSIGNED_INT ] ],
	[ GL2.DEPTH24_STENCIL8, [ GL.DEPTH_STENCIL, GL2.UNSIGNED_INT_24_8 ] ],
	// packed: the type says how
	[ GL.RGBA4, [ GL.RGBA, null ] ],
	[ 0x8D62 /* RGB565 */, [ GL.RGB, null ] ],
	[ 0x8057 /* RGB5_A1 */, [ GL.RGBA, null ] ],
] );

const RgFormats = new Set<number>( [ GL2.RG8, GL2.RG16F, GL2.RG32F, GL2.RG ] );

/** A renderbuffer's WebGL2 format: the WebGL1 one. */
const RenderbufferFormats = new Map<number, number>( [
	[ GL2.DEPTH_COMPONENT24, GL.DEPTH_COMPONENT16 ],
	[ GL2.DEPTH_COMPONENT32F, GL.DEPTH_COMPONENT16 ],
	[ GL2.DEPTH24_STENCIL8, GL.DEPTH_STENCIL ],
	[ GL2.DEPTH32F_STENCIL8, GL.DEPTH_STENCIL ],
	[ GL.RGBA8, GL.RGBA4 ],
	[ GL2.SRGB8_ALPHA8, 0x8C43 /* SRGB8_ALPHA8_EXT */ ],
	[ GL2.RGBA16F, 0x881A /* RGBA16F_EXT */ ],
	[ GL2.RGBA32F, 0x8814 /* RGBA32F_EXT */ ],
] );

/** WebGL2 pixel-store parameters: kept, so they read back. */
const PixelStore = new Set<number>( [
	GL2.UNPACK_ROW_LENGTH,
	GL2.UNPACK_IMAGE_HEIGHT,
	GL2.UNPACK_SKIP_PIXELS,
	GL2.UNPACK_SKIP_ROWS,
	GL2.UNPACK_SKIP_IMAGES,
	GL2.PACK_ROW_LENGTH,
	GL2.PACK_SKIP_PIXELS,
	GL2.PACK_SKIP_ROWS,
] );

/** WebGL2 texture parameters WebGL1 lacks: dropped. */
const TextureParams2 = new Set<number>( [
	GL2.TEXTURE_WRAP_R,
	GL2.TEXTURE_MIN_LOD,
	GL2.TEXTURE_MAX_LOD,
	GL2.TEXTURE_BASE_LEVEL,
	GL2.TEXTURE_MAX_LEVEL,
	GL2.TEXTURE_COMPARE_MODE,
	GL2.TEXTURE_COMPARE_FUNC,
] );

const MipmapFilters = new Set<number>( [
	GL.NEAREST_MIPMAP_NEAREST,
	GL.LINEAR_MIPMAP_NEAREST,
	GL.NEAREST_MIPMAP_LINEAR,
	GL.LINEAR_MIPMAP_LINEAR,
] );

/** The values of the WebGL2 constants, for telling them from WebGL1's. */
const Gl2Values = new Set<number>( Object.values( GL2 ) );

const PowerOfTwo = ( n: number ): boolean => ( n & ( n - 1 ) ) === 0 && n > 0;

/** What WebGL1 can't do: said once, by name. */
export class Gl1Unsupported extends Error {
	public constructor( what: string ) {
		super( `WebGL1: ${ what } is not available` );
		this.name = "Gl1Unsupported";
	}
}

/** A WebGL1 context standing in for a WebGL2 one, as `WebGL2On1` makes it. */
export interface Gl2On1Context {
	readonly Gl1: Gl1;
	readonly Caps: Gl1Caps;
}

/**
 * The WebGL1 context as a WebGL2 one, for three.js's WebGL2 backend with
 * GLSL ES 1.00 shaders (`Glsl1NodeBuilder`).
 */
export function WebGL2On1(
	gl: Gl1,
	options: Gl2On1Options = {},
): WebGL2RenderingContext & Gl2On1Context {
	return new Gl2On1( gl, options ).Context;
}

class Gl2On1 {
	public readonly Context: WebGL2RenderingContext & Gl2On1Context;

	private readonly _hidden: ( name: string ) => boolean;

	private readonly _vao: OES_vertex_array_object | null;

	private readonly _instancing: ANGLE_instanced_arrays | null;

	private readonly _drawBuffers: WEBGL_draw_buffers | null;

	private readonly _srgb: boolean;

	private readonly _depthTextures: boolean;

	private readonly _halfFloats: boolean;

	private readonly _floats: boolean;

	private readonly _programs = new WeakMap<WebGLProgram, ProgramInfo>();

	private readonly _sources = new WeakMap<WebGLShader, string>();

	private readonly _storages = new WeakMap<WebGLBuffer, Storage>();

	private readonly _textures = new WeakMap<WebGLTexture, TextureInfo>();

	private readonly _bindings: ( WebGLBuffer | null )[] = [];

	private readonly _pixelStore = new Map<number, number>();

	private readonly _vertexArrays = new Set<VertexArray>();

	private readonly _defaultVertexArray: VertexArray = {
		Attribs: new Map(),
		Elements: null,
	};

	private _vertexArray: VertexArray = this._defaultVertexArray;

	private _program: ProgramInfo | null = null;

	private _uniformBuffer: WebGLBuffer | null = null;

	private _arrayBuffer: WebGLBuffer | null = null;

	private _drawFramebuffer: WebGLFramebuffer | null = null;

	private _readFramebuffer: WebGLFramebuffer | null = null;

	private _unit = 0;

	/** The texture bound per unit and target. */
	private readonly _bound = new Map<string, WebGLTexture | null>();

	private _clearColor: [ number, number, number, number ] = [ 0, 0, 0, 0 ];

	private _clearDepth = 1;

	private _clearStencil = 0;

	public constructor(
		private readonly _gl: Gl1,
		options: Gl2On1Options,
	) {
		const hide = options.Hide ?? [];

		this._hidden = ( name ) => NeverShown.has( name )
			|| hide === "all"
			|| hide.includes( name );
		this._vao = this.ExtensionInternal( "OES_vertex_array_object" );
		this._instancing = this.ExtensionInternal( "ANGLE_instanced_arrays" );
		this._drawBuffers = this.ExtensionInternal( "WEBGL_draw_buffers" );
		this._srgb = this.ExtensionInternal( "EXT_sRGB" ) !== null;
		this._depthTextures = this.ExtensionInternal( "WEBGL_depth_texture" ) !== null;
		this._halfFloats = this.ExtensionInternal( "OES_texture_half_float" ) !== null;
		this._floats = this.ExtensionInternal( "OES_texture_float" ) !== null;
		// a shader can use these only once asked for (three.js only looks
		// whether they are there)
		for ( const name of ShaderExtensions ) {
			this.ExtensionInternal( name );
		}
		this.Context = this.BuildInternal();
	}

	private ExtensionInternal<T>( name: string ): T | null {
		return this._hidden( name ) ? null : this._gl.getExtension( name ) as T;
	}

	private get Caps(): Gl1Caps {
		const has = ( name: string ): boolean => this.ExtensionInternal(
			name,
		) !== null;

		return {
			// (filtered too: three.js samples its targets linearly)
			HalfFloatTarget: has( "OES_texture_half_float" )
				&& has( "OES_texture_half_float_linear" )
				&& has( "EXT_color_buffer_half_float" ),
			VertexArrays: this._vao !== null,
			Instancing: this._instancing !== null,
			DrawBuffers: this._drawBuffers !== null,
			UintIndices: has( "OES_element_index_uint" ),
			Srgb: this._srgb,
		};
	}

	/** The context: WebGL1's own members, WebGL2's constants, the stand-ins. */
	private BuildInternal(): WebGL2RenderingContext & Gl2On1Context {
		const gl = this._gl;
		const context: Record<string, unknown> = {};

		// (for...in: a WebGL context's members live on its prototype)

		for ( const key in gl ) {
			const value = ( gl as unknown as Record<string, unknown> )[key];

			if ( typeof value === "function" ) {
				context[key] = ( value as Fn ).bind( gl );
			} else if ( /^[A-Z0-9_]+$/u.test( key ) ) {
				context[key] = value;
			} else {
				Object.defineProperty( context, key, {
					get: () => ( gl as unknown as Record<
						string,
						unknown
					> )[key],
					set: ( v: unknown ) => {
						( gl as unknown as Record<string, unknown> )[key] = v;
					},
					enumerable: true,
				} );
			}
		}
		for ( const [ key, value ] of Object.entries( GL2 ) ) {
			context[key] ??= value;
		}
		Object.assign( context, this.StandInsInternal() );
		Object.defineProperty( context, "Gl1", { value: gl } );
		Object.defineProperty( context, "Caps", { get: () => this.Caps } );
		return context as unknown as WebGL2RenderingContext & Gl2On1Context;
	}


	private StandInsInternal(): Record<string, Fn> {
		const gl = this._gl;
		const Missing = ( what: string ) => (): never => {
			throw new Gl1Unsupported( what );
		};

		return {
			getExtension: ( name: string ) => this._hidden( name )
				? null
				: gl.getExtension( name ),
			getSupportedExtensions: () => ( gl.getSupportedExtensions() ?? [] )
				.filter( ( name ) => !this._hidden( name ) ),
			getParameter: ( name: number ) => this.GetParameterInternal( name ),
			pixelStorei: ( name: number, value: number ) => {
				if ( PixelStore.has( name ) ) {
					this._pixelStore.set( name, value );
				} else {
					gl.pixelStorei( name, value );
				}
			},

			// programs: attribute locations by order, uniform blocks by name
			shaderSource: ( shader: WebGLShader, source: string ) => {
				this._sources.set( shader, source );
				gl.shaderSource( shader, source );
			},
			attachShader: ( program: WebGLProgram, shader: WebGLShader ) => {
				this.ProgramInternal( program ).Shaders.push( shader );
				gl.attachShader( program, shader );
			},
			linkProgram: ( program: WebGLProgram ) => this.LinkInternal( program ),
			useProgram: ( program: WebGLProgram | null ) => {
				this._program = program ? this.ProgramInternal( program ) : null;
				gl.useProgram( program );
			},
			getUniformBlockIndex: ( program: WebGLProgram, name: string ) => {
				const index = this.ProgramInternal( program ).Blocks
					.findIndex( ( block ) => block.Name === name );

				return index < 0 ? GL2.INVALID_INDEX : index;
			},
			uniformBlockBinding: (
				program: WebGLProgram,
				index: number,
				binding: number,
			) => {
				// (INVALID_INDEX: a block the program doesn't use)
				const block = this.ProgramInternal( program ).Blocks[index];

				if ( block ) {
					block.Binding = binding;
				}
			},
			uniform1ui: (
				location: WebGLUniformLocation | null,
				x: number,
			) => gl.uniform1i( location, x ),

			// buffers: a uniform buffer lives here, the others on the GPU
			bindBuffer: ( target: number, buffer: WebGLBuffer | null ) => (
				this.BindBufferInternal( target, buffer )
			),
			bindBufferBase: (
				_: number,
				index: number,
				buffer: WebGLBuffer | null,
			) => {
				this._bindings[index] = buffer;
			},
			bufferData: (
				target: number,
				data: number | ArrayBufferView,
				usage: number,
				offset?: number,
				length?: number,
			) => this.BufferDataInternal( target, data, usage, offset, length ),
			bufferSubData: (
				target: number,
				at: number,
				data: ArrayBufferView,
				offset?: number,
				length?: number,
			) => this.BufferSubDataInternal( target, at, data, offset, length ),
			deleteBuffer: ( buffer: WebGLBuffer | null ) => {
				for ( const array of [
					this._defaultVertexArray,
					...this._vertexArrays,
				] ) {
					for ( const attrib of array.Attribs.values() ) {
						if ( attrib.Buffer === buffer ) {
							attrib.Buffer = null;
						}
					}
					if ( array.Elements === buffer ) {
						array.Elements = null;
					}
				}
				if ( buffer ) {
					this._storages.delete( buffer );
				}
				gl.deleteBuffer( buffer );
			},

			// vertex arrays: the extension's, or kept here and set at bind
			...this.VertexArraysInternal(),

			// draws: the uniform blocks go up first
			drawArrays: ( mode: number, first: number, count: number ) => {
				this.UploadInternal();
				gl.drawArrays( mode, first, count );
			},
			drawElements: (
				mode: number,
				count: number,
				type: number,
				offset: number,
			) => {
				this.UploadInternal();
				gl.drawElements( mode, count, type, offset );
			},
			drawArraysInstanced: (
				mode: number,
				first: number,
				count: number,
				instances: number,
			) => {
				this.UploadInternal();
				if ( this._instancing ) {
					this._instancing.drawArraysInstancedANGLE(
						mode,
						first,
						count,
						instances,
					);
				} else if ( instances === 1 ) {
					gl.drawArrays( mode, first, count );
				} else {
					throw new Gl1Unsupported(
						"instancing (ANGLE_instanced_arrays)",
					);
				}
			},
			drawElementsInstanced: (
				mode: number,
				count: number,
				type: number,
				offset: number,
				instances: number,
			) => {
				this.UploadInternal();
				if ( this._instancing ) {
					this._instancing.drawElementsInstancedANGLE(
						mode,
						count,
						type,
						offset,
						instances,
					);
				} else if ( instances === 1 ) {
					gl.drawElements( mode, count, type, offset );
				} else {
					throw new Gl1Unsupported(
						"instancing (ANGLE_instanced_arrays)",
					);
				}
			},

			// framebuffers: one binding, the read one kept apart
			bindFramebuffer: (
				target: number,
				framebuffer: WebGLFramebuffer | null,
			) => this.BindFramebufferInternal( target, framebuffer ),
			framebufferTexture2D: (
				_: number,
				attachment: number,
				target: number,
				texture: WebGLTexture | null,
				level: number,
			) => this.AttachInternal( attachment, target, texture, level ),
			readPixels: ( ...args: Parameters<Gl1["readPixels"]> ) => {
				if ( args.length > 7 || typeof args[6] === "number" ) {
					throw new Gl1Unsupported( "reading pixels into a buffer" );
				}
				this.ReadingInternal( () => gl.readPixels( ...args ) );
			},
			drawBuffers: ( buffers: number[] ) => {
				if ( this._drawBuffers ) {
					this._drawBuffers.drawBuffersWEBGL( buffers );
				} else if ( buffers.length > 1
					|| ( buffers.length === 1
						&& buffers[0] !== GL.BACK
						&& buffers[0] !== GL.COLOR_ATTACHMENT0 ) ) {
					throw new Gl1Unsupported(
						"several draw buffers (WEBGL_draw_buffers)",
					);
				}
			},
			readBuffer: ( source: number ) => {
				if ( source !== GL.BACK && source !== GL.COLOR_ATTACHMENT0 ) {
					throw new Gl1Unsupported(
						"reading another color attachment",
					);
				}
			},
			invalidateFramebuffer: () => undefined,
			invalidateSubFramebuffer: () => undefined,
			renderbufferStorage: (
				target: number,
				format: number,
				width: number,
				height: number,
			) => gl.renderbufferStorage(
				target,
				RenderbufferFormats.get( format ) ?? format,
				width,
				height,
			),
			renderbufferStorageMultisample: (
				target: number,
				_: number,
				format: number,
				width: number,
				height: number,
			) => gl.renderbufferStorage(
				target,
				RenderbufferFormats.get( format ) ?? format,
				width,
				height,
			),

			// clears of one buffer: a clear with its value, then the old one
			clearColor: ( r: number, g: number, b: number, a: number ) => {
				this._clearColor = [ r, g, b, a ];
				gl.clearColor( r, g, b, a );
			},
			clearDepth: ( depth: number ) => {
				this._clearDepth = depth;
				gl.clearDepth( depth );
			},
			clearStencil: ( stencil: number ) => {
				this._clearStencil = stencil;
				gl.clearStencil( stencil );
			},
			clearBufferfv: (
				buffer: number,
				_: number,
				values: ArrayLike<number>,
			) => this.ClearBufferInternal( buffer, values ),
			clearBufferiv: (
				buffer: number,
				_: number,
				values: ArrayLike<number>,
			) => this.ClearBufferInternal( buffer, values ),
			clearBufferuiv: (
				buffer: number,
				_: number,
				values: ArrayLike<number>,
			) => this.ClearBufferInternal( buffer, values ),
			clearBufferfi: (
				_: number,
				__: number,
				depth: number,
				stencil: number,
			) => {
				gl.clearDepth( depth );
				gl.clearStencil( stencil );
				gl.clear( GL.DEPTH_BUFFER_BIT | GL.STENCIL_BUFFER_BIT );
				gl.clearDepth( this._clearDepth );
				gl.clearStencil( this._clearStencil );
			},

			// textures: unsized formats, storage made of images, NPOT limits
			...this.TexturesInternal(),

			// fences: WebGL1 can't tell when the GPU is done - always done
			fenceSync: () => ( {} ),
			getSyncParameter: () => GL2.SIGNALED,
			clientWaitSync: () => GL2.ALREADY_SIGNALED,
			waitSync: () => undefined,
			deleteSync: () => undefined,

			vertexAttribIPointer: (
				index: number,
				size: number,
				type: number,
				stride: number,
				offset: number,
			) => this.Context.vertexAttribPointer(
				index,
				size,
				type,
				false,
				stride,
				offset,
			),

			blitFramebuffer: Missing( "blitFramebuffer" ),
			getBufferSubData: Missing( "getBufferSubData" ),
			texImage3D: Missing( "3D and array textures" ),
			texStorage3D: Missing( "3D and array textures" ),
			texSubImage3D: Missing( "3D and array textures" ),
			compressedTexSubImage3D: Missing( "3D and array textures" ),
			copyTexSubImage3D: Missing( "3D and array textures" ),
			framebufferTextureLayer: Missing( "3D and array textures" ),
			createQuery: Missing( "queries" ),
			beginTransformFeedback: Missing( "transform feedback" ),
			transformFeedbackVaryings: Missing( "transform feedback" ),
		};
	}

	private GetParameterInternal( name: number ): unknown {
		const gl = this._gl;

		if ( !Gl2Values.has( name ) ) {
			return gl.getParameter( name );
		}
		if ( PixelStore.has( name ) ) {
			return this._pixelStore.get( name ) ?? 0;
		}
		switch ( name ) {
			case GL2.MAX_UNIFORM_BLOCK_SIZE:
				return ( gl.getParameter(
					GL.MAX_VERTEX_UNIFORM_VECTORS,
				) as number )
					* 16;
			case GL2.MAX_DRAW_BUFFERS:
				return this._drawBuffers
					? gl.getParameter( GL.MAX_DRAW_BUFFERS_WEBGL )
					: 1;
			case GL2.MAX_COLOR_ATTACHMENTS:
				return this._drawBuffers
					? gl.getParameter( GL.MAX_COLOR_ATTACHMENTS_WEBGL )
					: 1;
			case GL2.MAX_UNIFORM_BUFFER_BINDINGS:
				return 24;
			case GL2.UNIFORM_BUFFER_OFFSET_ALIGNMENT:
				return 16;
			case GL2.DRAW_FRAMEBUFFER_BINDING:
				return this._drawFramebuffer;
			case GL2.READ_FRAMEBUFFER_BINDING:
				return this._readFramebuffer;
			default:
				// MAX_SAMPLES (no multisampled targets), 3D and array sizes...
				return 0;
		}
	}

	private ProgramInternal( program: WebGLProgram ): ProgramInfo {
		let info = this._programs.get( program );

		if ( !info ) {
			info = { Shaders: [], Blocks: [] };
			this._programs.set( program, info );
		}
		return info;
	}

	/**
	 * Links a program: its attributes get the locations three.js gives them
	 * (their order), its blocks the vec4 arrays they became.
	 */
	private LinkInternal( program: WebGLProgram ): void {
		const gl = this._gl;
		const info = this.ProgramInternal( program );
		const sources = info.Shaders.map(
			( shader ) => this._sources.get( shader ) ?? "",
		);
		const vertex = info.Shaders.findIndex(
			( shader ) => gl.getShaderParameter(
				shader,
				gl.SHADER_TYPE,
			) === GL.VERTEX_SHADER,
		);
		const attributes = vertex < 0
			? []
			: [
				...sources[vertex]!.matchAll(
					/^attribute\s+\w+\s+(\w+)\s*;/gmu,
				),
			];

		attributes.forEach( ( match, location ) => {
			gl.bindAttribLocation( program, location, match[1]! );
		} );
		gl.linkProgram( program );
		const layouts = new Map<string, UboLayout>();

		for ( const source of sources ) {
			for ( const layout of UboLayouts( source ) ) {
				layouts.set( layout.Name, layout );
			}
		}
		info.Blocks = [ ...layouts.values() ].map( ( layout ) => ( {
			...layout,
			Binding: 0,
			Location: gl.getUniformLocation(
				program,
				UboArrayName( layout.Name ),
			),
			Uploaded: null,
			Version: -1,
			Scratch: new Float32Array( layout.Vec4s * 4 ),
		} ) );
	}

	/** The program's blocks, from their buffers, if they changed. */
	private UploadInternal(): void {
		const gl = this._gl;

		for ( const block of this._program?.Blocks ?? [] ) {
			const buffer = this._bindings[block.Binding];
			const storage = buffer ? this._storages.get( buffer ) : undefined;

			if ( !storage || !block.Location
				|| ( block.Uploaded === storage
					&& block.Version === storage.Version ) ) {
				continue;
			}
			const data = block.Scratch;

			data.set( storage.Floats.subarray( 0, data.length ) );
			for ( const i of block.Ints ) {
				data[i] = storage.Ints[i]!;
			}
			for ( const i of block.Uints ) {
				data[i] = storage.Uints[i]!;
			}
			gl.uniform4fv( block.Location, data );
			block.Uploaded = storage;
			block.Version = storage.Version;
		}
	}

	private BindBufferInternal( target: number, buffer: WebGLBuffer | null ): void {
		const gl = this._gl;

		switch ( target ) {
			case GL2.UNIFORM_BUFFER:
				this._uniformBuffer = buffer;
				return;
			case GL.ARRAY_BUFFER:
				this._arrayBuffer = buffer;
				break;
			case GL.ELEMENT_ARRAY_BUFFER:
				this._vertexArray.Elements = buffer;
				break;
			default:
				throw new Gl1Unsupported(
					`buffer target 0x${ target.toString( 16 ) }`,
				);
		}
		gl.bindBuffer( target, buffer );
	}

	private BufferDataInternal(
		target: number,
		data: number | ArrayBufferView,
		usage: number,
		offset = 0,
		length?: number,
	): void {
		const view = typeof data === "number"
			? data
			: Part( data, offset, length );

		if ( target !== GL2.UNIFORM_BUFFER ) {
			this._gl.bufferData(
				target,
				view as ArrayBufferView,
				Usage( usage ),
			);
			return;
		}
		const bytes = new Uint8Array(
			typeof view === "number" ? view : view.byteLength,
		);

		if ( typeof view !== "number" ) {
			bytes.set(
				new Uint8Array( view.buffer, view.byteOffset, view.byteLength ),
			);
		}
		const whole = bytes.buffer;
		const storage = this._storages.get( this._uniformBuffer! );

		this._storages.set( this._uniformBuffer!, {
			Bytes: bytes,
			Floats: new Float32Array( whole, 0, bytes.byteLength >> 2 ),
			Ints: new Int32Array( whole, 0, bytes.byteLength >> 2 ),
			Uints: new Uint32Array( whole, 0, bytes.byteLength >> 2 ),
			Version: ( storage?.Version ?? 0 ) + 1,
		} );
	}

	private BufferSubDataInternal(
		target: number,
		at: number,
		data: ArrayBufferView,
		offset = 0,
		length?: number,
	): void {
		const view = Part( data, offset, length );

		if ( target !== GL2.UNIFORM_BUFFER ) {
			this._gl.bufferSubData( target, at, view );
			return;
		}
		const storage = this._storages.get( this._uniformBuffer! )!;
		const bytes = new Uint8Array(
			view.buffer,
			view.byteOffset,
			view.byteLength,
		);

		storage.Bytes.set(
			bytes.subarray( 0, storage.Bytes.byteLength - at ),
			at,
		);
		storage.Version++;
	}

	private VertexArraysInternal(): Record<string, Fn> {
		const gl = this._gl;
		const vao = this._vao;

		if ( vao ) {
			return {
				createVertexArray: () => vao.createVertexArrayOES(),
				bindVertexArray: (
					array: WebGLVertexArrayObjectOES | null,
				) => vao.bindVertexArrayOES( array ),
				deleteVertexArray: (
					array: WebGLVertexArrayObjectOES | null,
				) => vao.deleteVertexArrayOES( array ),
				vertexAttribDivisor: ( index: number, divisor: number ) => (
					this.DivisorInternal( index, divisor )
				),
			};
		}
		const Attrib = ( index: number ): Attrib => {
			let attrib = this._vertexArray.Attribs.get( index );

			if ( !attrib ) {
				attrib = {
					Enabled: false,
					Buffer: null,
					Size: 4,
					Type: GL.FLOAT,
					Normalized: false,
					Stride: 0,
					Offset: 0,
					Divisor: 0,
				};
				this._vertexArray.Attribs.set( index, attrib );
			}
			return attrib;
		};

		return {
			createVertexArray: () => {
				const array: VertexArray = {
					Attribs: new Map(),
					Elements: null,
				};

				this._vertexArrays.add( array );
				return array;
			},
			bindVertexArray: ( array: VertexArray | null ) => (
				this.BindVertexArrayInternal( array ?? this._defaultVertexArray )
			),
			deleteVertexArray: ( array: VertexArray | null ) => {
				if ( array && array === this._vertexArray ) {
					this.BindVertexArrayInternal( this._defaultVertexArray );
				}
				this._vertexArrays.delete( array! );
			},
			vertexAttribPointer: (
				index: number,
				size: number,
				type: number,
				normalized: boolean,
				stride: number,
				offset: number,
			) => {
				Object.assign( Attrib( index ), {
					Buffer: this._arrayBuffer,
					Size: size,
					Type: type,
					Normalized: normalized,
					Stride: stride,
					Offset: offset,
				} );
				gl.vertexAttribPointer(
					index,
					size,
					type,
					normalized,
					stride,
					offset,
				);
			},
			enableVertexAttribArray: ( index: number ) => {
				Attrib( index ).Enabled = true;
				gl.enableVertexAttribArray( index );
			},
			disableVertexAttribArray: ( index: number ) => {
				Attrib( index ).Enabled = false;
				gl.disableVertexAttribArray( index );
			},
			vertexAttribDivisor: ( index: number, divisor: number ) => {
				Attrib( index ).Divisor = divisor;
				this.DivisorInternal( index, divisor );
			},
		};
	}

	private DivisorInternal( index: number, divisor: number ): void {
		if ( this._instancing ) {
			this._instancing.vertexAttribDivisorANGLE( index, divisor );
		} else if ( divisor !== 0 ) {
			throw new Gl1Unsupported( "instancing (ANGLE_instanced_arrays)" );
		}
	}

	/** An emulated vertex array: its attributes and index buffer set again. */
	private BindVertexArrayInternal( array: VertexArray ): void {
		const gl = this._gl;
		const previous = this._vertexArray;

		for ( const [ index, attrib ] of previous.Attribs ) {
			if ( attrib.Enabled && !array.Attribs.get( index )?.Enabled ) {
				gl.disableVertexAttribArray( index );
			}
		}
		for ( const [ index, attrib ] of array.Attribs ) {
			if ( !attrib.Enabled ) {
				continue;
			}
			gl.bindBuffer( GL.ARRAY_BUFFER, attrib.Buffer );
			gl.vertexAttribPointer(
				index,
				attrib.Size,
				attrib.Type,
				attrib.Normalized,
				attrib.Stride,
				attrib.Offset,
			);
			gl.enableVertexAttribArray( index );
		}
		gl.bindBuffer( GL.ARRAY_BUFFER, this._arrayBuffer );
		gl.bindBuffer( GL.ELEMENT_ARRAY_BUFFER, array.Elements );
		this._vertexArray = array;
	}

	private BindFramebufferInternal(
		target: number,
		framebuffer: WebGLFramebuffer | null,
	): void {
		if ( target === GL2.READ_FRAMEBUFFER ) {
			this._readFramebuffer = framebuffer;
			return;
		}
		this._drawFramebuffer = framebuffer;
		if ( target === GL.FRAMEBUFFER ) {
			this._readFramebuffer = framebuffer;
		}
		this._gl.bindFramebuffer( GL.FRAMEBUFFER, framebuffer );
	}

	/** Whether a depth format is kept as a renderbuffer (no depth textures). */
	private RenderbufferDepthInternal( format: number ): boolean {
		return !this._depthTextures
			&& ( format === GL.DEPTH_COMPONENT || format === GL.DEPTH_STENCIL );
	}

	/**
	 * A texture attached; a depth one without depth textures, as a
	 * renderbuffer.
	 */
	private AttachInternal(
		attachment: number,
		target: number,
		texture: WebGLTexture | null,
		level: number,
	): void {
		const gl = this._gl;
		const info = texture ? this._textures.get( texture ) : undefined;

		if ( info?.Depth === undefined ) {
			gl.framebufferTexture2D(
				GL.FRAMEBUFFER,
				attachment,
				target,
				texture,
				level,
			);
			return;
		}
		if ( !info.Depth ) {
			info.Depth = gl.createRenderbuffer();
			gl.bindRenderbuffer( GL.RENDERBUFFER, info.Depth );
			gl.renderbufferStorage(
				GL.RENDERBUFFER,
				info.Format === GL.DEPTH_STENCIL
					? GL.DEPTH_STENCIL
					: GL.DEPTH_COMPONENT16,
				info.Width,
				info.Height,
			);
			gl.bindRenderbuffer( GL.RENDERBUFFER, null );
		}
		gl.framebufferRenderbuffer(
			GL.FRAMEBUFFER,
			attachment,
			GL.RENDERBUFFER,
			info.Depth,
		);
	}

	/** Runs a read from the read framebuffer (bound for it if it isn't). */
	private ReadingInternal( read: () => void ): void {
		const gl = this._gl;
		const other = this._readFramebuffer !== this._drawFramebuffer;

		if ( other ) {
			gl.bindFramebuffer( GL.FRAMEBUFFER, this._readFramebuffer );
		}
		read();
		if ( other ) {
			gl.bindFramebuffer( GL.FRAMEBUFFER, this._drawFramebuffer );
		}
	}

	private ClearBufferInternal( buffer: number, values: ArrayLike<number> ): void {
		const gl = this._gl;

		switch ( buffer ) {
			case GL.COLOR:
				gl.clearColor( values[0]!, values[1]!, values[2]!, values[3]! );
				gl.clear( GL.COLOR_BUFFER_BIT );
				gl.clearColor( ...this._clearColor );
				break;
			case GL.DEPTH:
				gl.clearDepth( values[0]! );
				gl.clear( GL.DEPTH_BUFFER_BIT );
				gl.clearDepth( this._clearDepth );
				break;
			default:
				gl.clearStencil( values[0]! );
				gl.clear( GL.STENCIL_BUFFER_BIT );
				gl.clearStencil( this._clearStencil );
		}
	}


	private TexturesInternal(): Record<string, Fn> {
		const gl = this._gl;
		const Bound = ( target: number ): WebGLTexture | null => {
			const cube = target >= GL.TEXTURE_CUBE_MAP_POSITIVE_X
				&& target < GL.TEXTURE_CUBE_MAP_POSITIVE_X + 6;

			return this._bound.get(
				`${ this._unit }:${ cube ? GL.TEXTURE_CUBE_MAP : target }`,
			)
				?? null;
		};
		const Info = ( target: number ): TextureInfo | undefined => {
			const texture = Bound( target );

			return texture ? this._textures.get( texture ) : undefined;
		};
		/** A mip level of a texture not a power of two (WebGL1 has none). */
		const Npot = (
			info: TextureInfo | undefined,
			level: number,
		): boolean => level > 0 && info !== undefined
			&& !( PowerOfTwo( info.Width ) && PowerOfTwo( info.Height ) );
		/** Makes the bound texture `width` x `height` of a WebGL2 format. */
		const Made = (
			target: number,
			format: number,
			width: number,
			height: number,
		) => {
			const texture = Bound( target );

			if ( !texture ) {
				return;
			}
			const info: TextureInfo = this._textures.get( texture )
				?? {
					Width: 0,
					Height: 0,
					Format: GL.RGBA,
					Rg: false,
					Params: new Map(),
				};

			Object.assign( info, {
				Width: width,
				Height: height,
				Format: Compressed( format ) ? format : this.FormatInternal( format ),
				Rg: RgFormats.has( format ),
			} );
			this._textures.set( texture, info );
			if ( this.RenderbufferDepthInternal( info.Format ) ) {
				info.Depth ??= null;
				return;
			}
			// what was asked before the size was known, now within NPOT limits
			for ( const [ name, value ] of info.Params ) {
				gl.texParameteri(
					this.TextureTargetInternal( target ),
					name,
					this.ParamInternal( info, name, value ),
				);
			}
		};
		const Type = ( type: number ): number => {
			if ( type === GL2.HALF_FLOAT ) {
				return GL.HALF_FLOAT_OES;
			}
			if ( type === GL2.FLOAT_32_UNSIGNED_INT_24_8_REV ) {
				throw new Gl1Unsupported( "32-bit float depth with stencil" );
			}
			return type;
		};
		const TexParameter = (
			target: number,
			name: number,
			value: number,
		) => {
			if ( TextureParams2.has( name ) ) {
				return;
			}
			const info = Info( target );

			if ( info ) {
				info.Params.set( name, value );
				gl.texParameteri(
					target,
					name,
					this.ParamInternal( info, name, value ),
				);
				return;
			}
			const texture = Bound( target );

			if ( texture ) {
				this._textures.set( texture, {
					Width: 0,
					Height: 0,
					Format: GL.RGBA,
					Rg: false,
					Params: new Map( [ [ name, value ] ] ),
				} );
			}
			gl.texParameteri( target, name, value );
		};

		return {
			activeTexture: ( unit: number ) => {
				this._unit = unit - GL.TEXTURE0;
				gl.activeTexture( unit );
			},
			bindTexture: ( target: number, texture: WebGLTexture | null ) => {
				if ( target !== GL.TEXTURE_2D
					&& target !== GL.TEXTURE_CUBE_MAP ) {
					throw new Gl1Unsupported( "3D and array textures" );
				}
				this._bound.set( `${ this._unit }:${ target }`, texture );
				gl.bindTexture( target, texture );
			},
			texParameteri: TexParameter,
			texParameterf: ( target: number, name: number, value: number ) => {
				if ( name === GL.TEXTURE_MIN_FILTER
				|| name === GL.TEXTURE_WRAP_S
					|| name === GL.TEXTURE_WRAP_T
					|| TextureParams2.has( name ) ) {
					TexParameter( target, name, value );
				} else {
					gl.texParameterf( target, name, value );
				}
			},
			texStorage2D: (
				target: number,
				levels: number,
				format: number,
				width: number,
				height: number,
			) => {
				// compressed: each level made when its data comes
				if ( Compressed( format ) ) {
					Made( target, format, width, height );
					return;
				}
				const [ format1, type ] = this.UnsizedInternal( format );
				const faces = target === GL.TEXTURE_CUBE_MAP ? 6 : 1;

				if ( this.RenderbufferDepthInternal( format1 ) ) {
					Made( target, format, width, height );
					return;
				}
				const [ type1 ] = this.TexelsInternal( type ?? GL.UNSIGNED_BYTE, null );

				// (a texture not a power of two: its first level alone)
				const count = PowerOfTwo( width ) && PowerOfTwo( height )
					? levels
					: 1;

				for ( let level = 0; level < count; level++ ) {
					for ( let face = 0; face < faces; face++ ) {
						gl.texImage2D(
							faces === 6
								? GL.TEXTURE_CUBE_MAP_POSITIVE_X + face
								: target,
							level,
							format1,
							Math.max( 1, width >> level ),
							Math.max( 1, height >> level ),
							0,
							format1,
							type1,
							null,
						);
					}
				}
				Made( target, format, width, height );
			},
			texImage2D: ( ...args: unknown[] ) => {
				const [ target, level, format ] = args as [
					number,
					number,
					number,
				];
				const [ format1, sizedType ] = this.UnsizedInternal( format );

				if ( Npot( Info( target ), level ) ) {
					return;
				}
				if ( args.length === 6 ) {
					// ( target, level, format, format, type, source )
					const source = args[5] as {
						width: number;
						height: number;
					};

					gl.texImage2D(
						target,
						level,
						format1,
						format1,
						this.TexelsInternal(
							sizedType ?? Type( args[4] as number ),
							null,
						)[0],
						source as TexImageSource,
					);
					if ( level === 0 ) {
						Made( target, format, source.width, source.height );
					}
					return;
				}
				const [ , , , width, height, , , type, pixels, offset ] =
					args as [
						number, number, number, number, number, number, number,
						number,
					ArrayBufferView | null, number | undefined,
					];

				if ( this.RenderbufferDepthInternal( format1 ) ) {
					Made( target, format, width, height );
					return;
				}
				const [ type1, texels ] = this.TexelsInternal(
					sizedType ?? Type( type ),
					RgFormats.has( format ) && pixels
						? Rgba(
							Part( pixels, offset ?? 0, width * height * 2 ),
						)
						: pixels && Part( pixels, offset ?? 0 ),
				);

				gl.texImage2D(
					target,
					level,
					format1,
					width,
					height,
					0,
					format1,
					type1,
					texels,
				);
				if ( level === 0 ) {
					Made( target, format, width, height );
				}
			},
			texSubImage2D: ( ...args: unknown[] ) => {
				const [ target, level, x, y ] = args as [
					number,
					number,
					number,
					number,
				];
				const info = Info( target );
				const format = info?.Format ?? GL.RGBA;

				if ( Npot( info, level ) ) {
					return;
				}
				if ( args.length === 7 ) {
					// ( target, level, x, y, format, type, source )
					gl.texSubImage2D(
						target,
						level,
						x,
						y,
						format,
						this.TexelsInternal( Type( args[5] as number ), null )[0],
						args[6] as TexImageSource,
					);
					return;
				}
				const [ , , , , width, height, , type, pixels, offset ] =
					args as [
						number, number, number, number, number, number, number,
						number,
						ArrayBufferView, number | undefined,
					];

				const [ type1, texels ] = this.TexelsInternal(
					Type( type ),
					info?.Rg
						? Rgba(
							Part( pixels, offset ?? 0, width * height * 2 ),
						)
						: Part( pixels, offset ?? 0 ),
				);

				gl.texSubImage2D(
					target,
					level,
					x,
					y,
					width,
					height,
					format,
					type1,
					texels,
				);
			},
			compressedTexSubImage2D: (
				target: number,
				level: number,
				x: number,
				y: number,
				width: number,
				height: number,
				format: number,
				data: ArrayBufferView,
				offset?: number,
				length?: number,
			) => {
				const view = Part( data, offset ?? 0, length );

				if ( Npot( Info( target ), level ) ) {
					return;
				}
				// a whole level of storage: made now, with its data
				if ( x === 0 && y === 0 && Info( target )?.Format === format ) {
					gl.compressedTexImage2D(
						target,
						level,
						format,
						width,
						height,
						0,
						view,
					);
				} else {
					gl.compressedTexSubImage2D(
						target,
						level,
						x,
						y,
						width,
						height,
						format,
						view,
					);
				}
			},
			generateMipmap: ( target: number ) => {
				const info = Info( target );

				if ( !info || ( PowerOfTwo( info.Width )
					&& PowerOfTwo( info.Height ) ) ) {
					gl.generateMipmap( target );
				}
			},
		};
	}

	/**
	 * Texels of a type WebGL1 has: half and full floats as bytes (0 to 1)
	 * where the browser lacks float textures.
	 */
	private TexelsInternal(
		type: number,
		data: ArrayBufferView | null,
	): [ number, ArrayBufferView | null ] {
		const half = type === GL.HALF_FLOAT_OES && !this._halfFloats;

		if ( !half && ( type !== GL.FLOAT || this._floats ) ) {
			return [ type, data ];
		}
		if ( !data ) {
			return [ GL.UNSIGNED_BYTE, null ];
		}
		const source = data as Uint16Array | Float32Array;
		const bytes = new Uint8Array( source.length );

		for ( let i = 0; i < source.length; i++ ) {
			const value = half ? HalfToFloat( source[i]! ) : source[i]!;

			bytes[i] = Math.round( Math.min( 1, Math.max( 0, value ) ) * 255 );
		}
		return [ GL.UNSIGNED_BYTE, bytes ];
	}

	/**
	 * A WebGL2 format (sized or not) as WebGL1's format, and the type if it
	 * says.
	 */
	private UnsizedInternal( format: number ): readonly [ number, number | null ] {
		if ( format === GL2.RG || format === GL2.RED ) {
			return [ format === GL2.RG ? GL.RGBA : GL.LUMINANCE, null ];
		}
		const sized = Sized.get( format );

		if ( !sized ) {
			if ( Gl2Values.has( format ) ) {
				throw new Gl1Unsupported(
					`texture format 0x${ format.toString( 16 ) }`,
				);
			}
			return [ format, null ];
		}
		if ( sized[0] === GL.SRGB_ALPHA_EXT && !this._srgb ) {
			// colours stay as they are (no sRGB decode on sampling)
			return [ GL.RGBA, GL.UNSIGNED_BYTE ];
		}
		return sized;
	}

	private FormatInternal( format: number ): number {
		return this.UnsizedInternal( format )[0];
	}

	/** Cube faces are set through the cube. */
	private TextureTargetInternal( target: number ): number {
		return target >= GL.TEXTURE_CUBE_MAP_POSITIVE_X
			&& target < GL.TEXTURE_CUBE_MAP_POSITIVE_X + 6
			? GL.TEXTURE_CUBE_MAP
			: target;
	}

	/**
	 * A texture parameter within WebGL1's limits for a texture not a power of
	 * two.
	 */
	private ParamInternal( info: TextureInfo, name: number, value: number ): number {
		const npot = info.Width > 0
			&& !( PowerOfTwo( info.Width ) && PowerOfTwo( info.Height ) );

		if ( !npot ) {
			return value;
		}
		if ( name === GL.TEXTURE_WRAP_S || name === GL.TEXTURE_WRAP_T ) {
			return GL.CLAMP_TO_EDGE;
		}
		if ( name === GL.TEXTURE_MIN_FILTER && MipmapFilters.has( value ) ) {
			return value === GL.NEAREST_MIPMAP_NEAREST
				|| value === GL.NEAREST_MIPMAP_LINEAR
				? GL.NEAREST
				: GL.LINEAR;
		}
		return value;
	}
}

/**
 * Whether a format is a compressed one (S3TC, RGTC, BPTC, ETC, PVRTC, ASTC:
 * WebGL1 has them through their extensions).
 */
function Compressed( format: number ): boolean {
	return ( format >= 0x83F0 && format <= 0x83F3 )
		|| ( format >= 0x8C4C && format <= 0x8C4F )
		|| ( format >= 0x8DBB && format <= 0x8DBE )
		|| ( format >= 0x8E8C && format <= 0x8E8F )
		|| ( format >= 0x8C00 && format <= 0x8C03 )
		|| format === 0x8D64
		|| ( format >= 0x9270 && format <= 0x9279 )
		|| ( format >= 0x93B0 && format <= 0x93DD );
}

/** WebGL2 usages (copy, read) as the draw one WebGL1 has. */
function Usage( usage: number ): number {
	switch ( usage ) {
		case GL2.STATIC_READ:
		case GL2.STATIC_COPY:
			return 0x88E4; // STATIC_DRAW
		case GL2.DYNAMIC_READ:
		case GL2.DYNAMIC_COPY:
			return 0x88E8; // DYNAMIC_DRAW
		case GL2.STREAM_READ:
		case GL2.STREAM_COPY:
			return 0x88E0; // STREAM_DRAW
		default:
			return usage;
	}
}

/** WebGL2's ( data, offset, length ) - in elements - as a view of its own. */
function Part(
	data: ArrayBufferView,
	offset: number,
	length?: number,
): ArrayBufferView {
	if ( offset === 0 && length === undefined ) {
		return data;
	}
	const size = ( data as Uint8Array ).BYTES_PER_ELEMENT ?? 1;
	const count = length ?? ( data.byteLength / size - offset );
	const View = data.constructor as new (
		buffer: ArrayBufferLike,
		offset: number,
		length: number,
	) => ArrayBufferView;

	return new View( data.buffer, data.byteOffset + offset * size, count );
}

/** Two channels a texel as four: ( r, g, 0, 1 ) (1 as the type has it). */
function Rgba( data: ArrayBufferView ): ArrayBufferView {
	const source = data as unknown as Uint8Array | Uint16Array | Float32Array;
	const View = source.constructor as new ( length: number ) => typeof source;
	const out = new View( source.length * 2 );
	const one = source instanceof Uint8Array
		? 255
		: source instanceof Uint16Array
			? 0x3C00
			: 1;

	for ( let i = 0, j = 0; i < source.length; i += 2, j += 4 ) {
		out[j] = source[i]!;
		out[j + 1] = source[i + 1]!;
		out[j + 3] = one;
	}
	return out;
}

/** A half float's bits as the number. */
function HalfToFloat( bits: number ): number {
	const sign = bits & 0x8000 ? -1 : 1;
	const exponent = ( bits >> 10 ) & 0x1F;
	const fraction = bits & 0x3FF;

	if ( exponent === 0 ) {
		return sign * 2 ** -14 * ( fraction / 1024 );
	}
	if ( exponent === 0x1F ) {
		return fraction ? Number.NaN : sign * Infinity;
	}
	return sign * 2 ** ( exponent - 15 ) * ( 1 + fraction / 1024 );
}
