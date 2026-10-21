/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { Gl1Unsupported, WebGL2On1, type Gl2On1Options } from "../Source/WebGL1/Gl2On1";
import { Gl2Constants as GL2 } from "../Source/WebGL1/Gl2Constants";
import { UboLayouts, UboMarker } from "../Source/WebGL1/Ubo";

// A WebGL1 context that records its calls: the extensions a browser may or
// may not have, and what the stand-ins do with and without each.

const GL = {
	ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, FRAMEBUFFER: 0x8D40, RENDERBUFFER: 0x8D41,
	VERTEX_SHADER: 0x8B31, FRAGMENT_SHADER: 0x8B30, SHADER_TYPE: 0x8B4F, COLOR: 0x1800, DEPTH: 0x1801, STENCIL: 0x1802,
	BACK: 0x0405, COLOR_ATTACHMENT0: 0x8CE0, COLOR_ATTACHMENT1: 0x8CE1, DEPTH_ATTACHMENT: 0x8D00, TEXTURE0: 0x84C0,
	TEXTURE_2D: 0x0DE1, TEXTURE_CUBE_MAP: 0x8513, CUBE_X: 0x8515, MIN: 0x2801, MAG: 0x2800, WRAP_S: 0x2802, WRAP_T: 0x2803,
	REPEAT: 0x2901, CLAMP: 0x812F, NEAREST: 0x2600, LINEAR: 0x2601, NEAREST_MIPMAP_NEAREST: 0x2700, LINEAR_MIPMAP_LINEAR: 0x2703,
	RGBA: 0x1908, RGB: 0x1907, LUMINANCE: 0x1909, DEPTH_COMPONENT: 0x1902, DEPTH_STENCIL: 0x84F9, DEPTH_COMPONENT16: 0x81A5,
	RGBA8: 0x8058, UNSIGNED_BYTE: 0x1401, UNSIGNED_INT: 0x1405, FLOAT: 0x1406, HALF_FLOAT_OES: 0x8D61, SRGB_ALPHA_EXT: 0x8C42,
	STATIC_DRAW: 0x88E4, DYNAMIC_DRAW: 0x88E8, STREAM_DRAW: 0x88E0, MAX_VERTEX_UNIFORM_VECTORS: 0x8DFB, VIEWPORT: 0x0BA2,
	TRIANGLES: 4, ANISOTROPY: 0x84FE,
} as const;

const Methods = [
	"getExtension", "getSupportedExtensions", "getParameter", "pixelStorei", "shaderSource", "attachShader",
	"getShaderParameter", "bindAttribLocation", "linkProgram", "getUniformLocation", "useProgram", "uniform1i",
	"uniform4fv", "bindBuffer", "bufferData", "bufferSubData", "deleteBuffer", "drawArrays", "drawElements",
	"vertexAttribPointer", "enableVertexAttribArray", "disableVertexAttribArray", "bindFramebuffer", "readPixels",
	"renderbufferStorage", "clearColor", "clearDepth", "clearStencil", "clear", "texParameteri", "texParameterf",
	"texImage2D", "texSubImage2D", "generateMipmap", "activeTexture", "bindTexture", "createRenderbuffer",
	"bindRenderbuffer", "framebufferRenderbuffer", "framebufferTexture2D", "flush", "compressedTexImage2D",
	"compressedTexSubImage2D",
] as const;

const ExtensionNames = [
	"OES_vertex_array_object", "ANGLE_instanced_arrays", "WEBGL_draw_buffers", "EXT_sRGB", "WEBGL_depth_texture",
	"OES_texture_half_float", "OES_texture_half_float_linear", "OES_texture_float", "EXT_color_buffer_half_float", "OES_element_index_uint",
	"WEBGL_multi_draw",
];

function Fake( options: Gl2On1Options = {}, supported: string[] | null = ExtensionNames ) {
	const calls: unknown[][] = [];
	const Record = ( name: string, result?: ( ...args: never[] ) => unknown ) => vi.fn( ( ...args: unknown[] ) => {
		calls.push( [ name, ...args ] );
		return result?.( ...( args as never[] ) );
	} );
	const extensions: Record<string, Record<string, unknown>> = {
		OES_vertex_array_object: {
			createVertexArrayOES: Record( "createVertexArrayOES", () => ( { vao: true } ) ),
			bindVertexArrayOES: Record( "bindVertexArrayOES" ),
			deleteVertexArrayOES: Record( "deleteVertexArrayOES" ),
		},
		ANGLE_instanced_arrays: {
			drawArraysInstancedANGLE: Record( "drawArraysInstancedANGLE" ),
			drawElementsInstancedANGLE: Record( "drawElementsInstancedANGLE" ),
			vertexAttribDivisorANGLE: Record( "vertexAttribDivisorANGLE" ),
		},
		WEBGL_draw_buffers: { drawBuffersWEBGL: Record( "drawBuffersWEBGL" ) },
	};
	const gl: Record<string, unknown> = { SHADER_TYPE: GL.SHADER_TYPE, RGBA: GL.RGBA, drawingBufferColorSpace: "srgb" };

	Object.defineProperty( gl, "drawingBufferWidth", { get: () => 640, enumerable: true } );
	for ( const name of Methods ) {
		gl[name] = Record( name );
	}
	gl["getExtension"] = Record( "getExtension", ( name: string ) => supported?.includes( name ) ? extensions[name] ?? { name } : null );
	gl["getSupportedExtensions"] = Record( "getSupportedExtensions", () => supported );
	gl["getShaderParameter"] = Record( "getShaderParameter", ( shader: { type: number; } ) => shader.type );
	gl["getUniformLocation"] = Record( "getUniformLocation", ( _: unknown, name: string ) => name.includes( "gone" ) ? null : `loc:${ name }` );
	gl["getParameter"] = Record( "getParameter", ( name: number ) => name === GL.MAX_VERTEX_UNIFORM_VECTORS ? 256 : 8 );
	gl["createRenderbuffer"] = Record( "createRenderbuffer", () => ( { renderbuffer: true } ) );

	const context = WebGL2On1( gl as unknown as WebGLRenderingContext, options ) as unknown as Record<string, ( ...args: unknown[] ) => unknown> & { Caps: Record<string, boolean>; Gl1: unknown; };
	const Calls = ( name: string ) => calls.filter( ( call ) => call[0] === name ).map( ( call ) => call.slice( 1 ) );
	const Clear = () => {
		calls.length = 0;
	};

	return { gl, context, calls, Calls, Clear };
}

const Bare = { Hide: "all" } as const;

describe( "a WebGL1 context as a WebGL2 one", () => {
	it( "has WebGL1's members, WebGL2's constants, and says what it can do", () => {
		const { gl, context, Calls } = Fake();

		context["flush"]!();
		expect( Calls( "flush" ) ).toHaveLength( 1 );
		expect( [ context["SHADER_TYPE"], context["UNIFORM_BUFFER"], context["drawingBufferWidth"] ] ).toEqual( [ GL.SHADER_TYPE, GL2.UNIFORM_BUFFER, 640 ] );
		( context as Record<string, unknown> )["drawingBufferColorSpace"] = "display-p3";
		expect( gl["drawingBufferColorSpace"] ).toBe( "display-p3" );
		expect( context.Gl1 ).toBe( gl );
		expect( context.Caps ).toEqual( { HalfFloatTarget: true, VertexArrays: true, Instancing: true, DrawBuffers: true, UintIndices: true, Srgb: true } );
		expect( Fake( Bare ).context.Caps ).toEqual( { HalfFloatTarget: false, VertexArrays: false, Instancing: false, DrawBuffers: false, UintIndices: false, Srgb: false } );
		expect( Fake( { Hide: [ "OES_texture_half_float_linear" ] } ).context.Caps["HalfFloatTarget"] ).toBe( false );
	} );

	it( "shows the extensions it lets through, never the ones three.js would draw past it with", () => {
		const { context } = Fake( { Hide: [ "EXT_sRGB" ] } );

		expect( context["getExtension"]!( "EXT_sRGB" ) ).toBeNull();
		expect( context["getExtension"]!( "WEBGL_multi_draw" ) ).toBeNull();
		expect( context["getExtension"]!( "OES_element_index_uint" ) ).toEqual( { name: "OES_element_index_uint" } );
		expect( context["getSupportedExtensions"]!() ).not.toContain( "EXT_sRGB" );
		expect( context["getSupportedExtensions"]!() ).not.toContain( "WEBGL_multi_draw" );
		expect( Fake( {}, null ).context["getSupportedExtensions"]!() ).toEqual( [] );
	} );

	it( "answers WebGL2's parameters: kept pixel-store ones, limits by what it has", () => {
		const { context, Calls } = Fake();
		const bare = Fake( Bare ).context;
		const Get = ( name: number, on = context ) => on["getParameter"]!( name );

		expect( Get( GL.VIEWPORT ) ).toBe( 8 );
		expect( Get( GL2.UNPACK_ROW_LENGTH ) ).toBe( 0 );
		context["pixelStorei"]!( GL2.UNPACK_ROW_LENGTH, 16 );
		context["pixelStorei"]!( 0x0CF5, 4 );
		expect( Get( GL2.UNPACK_ROW_LENGTH ) ).toBe( 16 );
		expect( Calls( "pixelStorei" ) ).toEqual( [ [ 0x0CF5, 4 ] ] );
		expect( Get( GL2.MAX_UNIFORM_BLOCK_SIZE ) ).toBe( 256 * 16 );
		expect( [ Get( GL2.MAX_DRAW_BUFFERS ), Get( GL2.MAX_DRAW_BUFFERS, bare ) ] ).toEqual( [ 8, 1 ] );
		expect( [ Get( GL2.MAX_COLOR_ATTACHMENTS ), Get( GL2.MAX_COLOR_ATTACHMENTS, bare ) ] ).toEqual( [ 8, 1 ] );
		expect( [ Get( GL2.MAX_UNIFORM_BUFFER_BINDINGS ), Get( GL2.UNIFORM_BUFFER_OFFSET_ALIGNMENT ), Get( GL2.MAX_SAMPLES ) ] ).toEqual( [ 24, 16, 0 ] );
		const framebuffer = {};

		context["bindFramebuffer"]!( GL2.DRAW_FRAMEBUFFER, framebuffer );
		expect( [ Get( GL2.DRAW_FRAMEBUFFER_BINDING ), Get( GL2.READ_FRAMEBUFFER_BINDING ) ] ).toEqual( [ framebuffer, null ] );
	} );
} );

/** A linked program: a vertex shader with two attributes, two blocks. */
function Program( context: Record<string, ( ...args: unknown[] ) => unknown>, more: { vertex?: boolean; source?: boolean; } = {} ) {
	const program = { program: true };
	const vertex = { type: GL.VERTEX_SHADER };
	const fragment = { type: GL.FRAGMENT_SHADER };
	const render = UboMarker( { Name: "render", Vec4s: 1, Ints: [ 1 ], Uints: [ 2 ] } );
	const object = UboMarker( { Name: "object", Vec4s: 1, Ints: [], Uints: [] } );
	const gone = UboMarker( { Name: "gone", Vec4s: 1, Ints: [], Uints: [] } );

	if ( more.vertex !== false ) {
		context["shaderSource"]!( vertex, `${ render }\nattribute vec3 position;\nattribute vec3 normal;\n` );
		context["attachShader"]!( program, vertex );
	}
	if ( more.source !== false ) {
		context["shaderSource"]!( fragment, `${ render }\n${ object }\n${ gone }\n` );
	}
	context["attachShader"]!( program, fragment );
	context["linkProgram"]!( program );
	return program;
}

describe( "uniform blocks, as vec4 arrays", () => {
	it( "link: attributes in three.js's order, blocks by name", () => {
		const { context, Calls } = Fake();
		const program = Program( context );

		expect( Calls( "bindAttribLocation" ) ).toEqual( [ [ program, 0, "position" ], [ program, 1, "normal" ] ] );
		expect( Calls( "linkProgram" ) ).toEqual( [ [ program ] ] );
		expect( [ "render", "object", "gone", "other" ].map( ( name ) => context["getUniformBlockIndex"]!( program, name ) ) )
			.toEqual( [ 0, 1, 2, GL2.INVALID_INDEX ] );
		// a program of a fragment shader alone; a shader with no source
		Program( context, { vertex: false } );
		Program( context, { vertex: false, source: false } );
		expect( Calls( "bindAttribLocation" ) ).toHaveLength( 2 );
	} );

	it( "go up before a draw, when changed: their floats, ints and uints as floats", () => {
		const { context, Calls, Clear } = Fake();
		const program = Program( context );
		const buffer = { buffer: 1 };
		const bytes = new ArrayBuffer( 16 );

		new Float32Array( bytes ).set( [ 1.5, 0, 0, 4 ] );
		new Int32Array( bytes )[1] = -7;
		new Uint32Array( bytes )[2] = 9;
		context["uniformBlockBinding"]!( program, 0, 3 );
		// a block the program doesn't use: INVALID_INDEX, nothing to bind
		context["uniformBlockBinding"]!( program, GL2.INVALID_INDEX, 5 );
		context["uniformBlockBinding"]!( program, 1, 4 );
		context["bindBuffer"]!( GL2.UNIFORM_BUFFER, buffer );
		context["bufferData"]!( GL2.UNIFORM_BUFFER, new Float32Array( bytes ), GL.DYNAMIC_DRAW );
		context["bindBufferBase"]!( GL2.UNIFORM_BUFFER, 3, buffer );
		expect( Calls( "bindBuffer" ) ).toEqual( [] );
		context["useProgram"]!( program );
		context["drawArrays"]!( GL.TRIANGLES, 0, 3 );
		// "object" has no buffer bound, "gone" no location
		expect( Calls( "uniform4fv" ) ).toEqual( [ [ "loc:cse_ubo_render", new Float32Array( [ 1.5, -7, 9, 4 ] ) ] ] );
		Clear();
		context["drawElements"]!( GL.TRIANGLES, 3, 0x1403, 0 );
		expect( Calls( "uniform4fv" ) ).toEqual( [] );
		expect( Calls( "drawElements" ) ).toHaveLength( 1 );
		// a part of it, as WebGL2 gives it ( at, data, offset, length )
		context["bufferSubData"]!( GL2.UNIFORM_BUFFER, 12, new Float32Array( [ 0, 2.5, 0 ] ), 1, 1 );
		context["drawArrays"]!( GL.TRIANGLES, 0, 3 );
		expect( Calls( "uniform4fv" )[0]![1] ).toEqual( new Float32Array( [ 1.5, -7, 9, 2.5 ] ) );
		// made anew by size: zeros
		Clear();
		context["bufferData"]!( GL2.UNIFORM_BUFFER, 16, GL.DYNAMIC_DRAW );
		context["drawArrays"]!( GL.TRIANGLES, 0, 3 );
		expect( Calls( "uniform4fv" )[0]![1] ).toEqual( new Float32Array( 4 ) );
		// no program: nothing to send
		Clear();
		context["useProgram"]!( null );
		context["drawArrays"]!( GL.TRIANGLES, 0, 3 );
		expect( Calls( "uniform4fv" ) ).toEqual( [] );
		context["uniform1ui"]!( "loc", 3 );
		expect( Calls( "uniform1i" ) ).toEqual( [ [ "loc", 3 ] ] );
	} );

	it( "are described by a line of the shader", () => {
		expect( UboLayouts( `x\n${ UboMarker( { Name: "a", Vec4s: 3, Ints: [ 1, 2 ], Uints: [] } ) }\ny` ) )
			.toEqual( [ { Name: "a", Vec4s: 3, Ints: [ 1, 2 ], Uints: [] } ] );
	} );
} );

describe( "buffers", () => {
	it( "other targets on the GPU: WebGL2's ( data, offset, length ) and usages as WebGL1's", () => {
		const { context, Calls } = Fake();
		const buffer = {};

		context["bindBuffer"]!( GL.ARRAY_BUFFER, buffer );
		context["bufferData"]!( GL.ARRAY_BUFFER, new Float32Array( [ 1, 2, 3, 4 ] ), GL2.STATIC_COPY, 1, 2 );
		context["bufferData"]!( GL.ARRAY_BUFFER, new Float32Array( [ 1, 2, 3 ] ), GL2.DYNAMIC_READ, 1 );
		context["bufferData"]!( GL.ARRAY_BUFFER, 64, GL2.STREAM_COPY );
		for ( const usage of [ GL2.STATIC_READ, GL2.DYNAMIC_COPY, GL2.STREAM_READ, GL.STATIC_DRAW ] ) {
			context["bufferData"]!( GL.ARRAY_BUFFER, 4, usage );
		}
		context["bufferSubData"]!( GL.ARRAY_BUFFER, 8, new DataView( new ArrayBuffer( 8 ) ), 2, 4 );
		const data = Calls( "bufferData" );

		expect( Calls( "bindBuffer" ) ).toEqual( [ [ GL.ARRAY_BUFFER, buffer ] ] );
		expect( data[0] ).toEqual( [ GL.ARRAY_BUFFER, new Float32Array( [ 2, 3 ] ), GL.STATIC_DRAW ] );
		expect( data[1] ).toEqual( [ GL.ARRAY_BUFFER, new Float32Array( [ 2, 3 ] ), GL.DYNAMIC_DRAW ] );
		expect( data.slice( 2 ).map( ( call ) => call[2] ) ).toEqual( [ GL.STREAM_DRAW, GL.STATIC_DRAW, GL.DYNAMIC_DRAW, GL.STREAM_DRAW, GL.STATIC_DRAW ] );
		expect( ( Calls( "bufferSubData" )[0]![2] as DataView ).byteLength ).toBe( 4 );
		expect( () => context["bindBuffer"]!( GL2.PIXEL_PACK_BUFFER, buffer ) ).toThrow( Gl1Unsupported );
	} );
} );

describe( "vertex arrays", () => {
	it( "are the extension's where it is", () => {
		const { context, Calls } = Fake();
		const array = context["createVertexArray"]!();

		context["bindVertexArray"]!( array );
		context["deleteVertexArray"]!( array );
		context["vertexAttribDivisor"]!( 1, 1 );
		expect( [ Calls( "bindVertexArrayOES" ), Calls( "deleteVertexArrayOES" ), Calls( "vertexAttribDivisorANGLE" ) ] )
			.toEqual( [ [ [ array ] ], [ [ array ] ], [ [ 1, 1 ] ] ] );
		context["vertexAttribIPointer"]!( 2, 1, 0x1404, 4, 0 );
		expect( Calls( "vertexAttribPointer" ) ).toEqual( [ [ 2, 1, 0x1404, false, 4, 0 ] ] );
	} );

	it( "are kept and set again at bind without it", () => {
		const { context, Calls, Clear } = Fake( { Hide: [ "OES_vertex_array_object" ] } );
		const [ positions, normals, indices ] = [ { b: 1 }, { b: 2 }, { b: 3 } ];
		const a = context["createVertexArray"]!();
		const b = context["createVertexArray"]!();

		context["bindVertexArray"]!( a );
		context["bindBuffer"]!( GL.ARRAY_BUFFER, positions );
		context["vertexAttribPointer"]!( 0, 3, GL.FLOAT, false, 12, 0 );
		context["enableVertexAttribArray"]!( 0 );
		context["bindBuffer"]!( GL.ARRAY_BUFFER, normals );
		context["vertexAttribIPointer"]!( 1, 3, GL.FLOAT, 12, 0 );
		context["enableVertexAttribArray"]!( 1 );
		context["vertexAttribDivisor"]!( 1, 1 );
		context["enableVertexAttribArray"]!( 2 );
		context["disableVertexAttribArray"]!( 2 );
		context["bindBuffer"]!( GL.ELEMENT_ARRAY_BUFFER, indices );
		context["bindVertexArray"]!( b );
		expect( Calls( "disableVertexAttribArray" ).slice( -2 ) ).toEqual( [ [ 0 ], [ 1 ] ] );
		Clear();
		context["bindVertexArray"]!( a );
		expect( Calls( "vertexAttribPointer" ) ).toEqual( [ [ 0, 3, GL.FLOAT, false, 12, 0 ], [ 1, 3, GL.FLOAT, false, 12, 0 ] ] );
		expect( Calls( "bindBuffer" ) ).toEqual( [ [ GL.ARRAY_BUFFER, positions ], [ GL.ARRAY_BUFFER, normals ], [ GL.ARRAY_BUFFER, normals ], [ GL.ELEMENT_ARRAY_BUFFER, indices ] ] );
		// a buffer deleted is gone from them; the array bound, deleted: the default one
		context["deleteBuffer"]!( positions );
		context["deleteBuffer"]!( indices );
		context["deleteBuffer"]!( null );
		Clear();
		context["deleteVertexArray"]!( a );
		context["bindVertexArray"]!( a );
		// (unbound by the delete, then a again: no positions, no indices)
		expect( Calls( "bindBuffer" ).slice( 2 ) ).toEqual( [ [ GL.ARRAY_BUFFER, null ], [ GL.ARRAY_BUFFER, normals ], [ GL.ARRAY_BUFFER, normals ], [ GL.ELEMENT_ARRAY_BUFFER, null ] ] );
		context["deleteVertexArray"]!( b );
		context["deleteVertexArray"]!( null );
		context["bindVertexArray"]!( null );
	} );
} );

describe( "draws", () => {
	it( "instanced through the extension; without it, one instance or none", () => {
		const { context, Calls } = Fake();
		const bare = Fake( Bare );

		context["drawArraysInstanced"]!( GL.TRIANGLES, 0, 3, 5 );
		context["drawElementsInstanced"]!( GL.TRIANGLES, 3, 0x1403, 0, 5 );
		expect( [ Calls( "drawArraysInstancedANGLE" ), Calls( "drawElementsInstancedANGLE" ) ] ).toEqual( [ [ [ GL.TRIANGLES, 0, 3, 5 ] ], [ [ GL.TRIANGLES, 3, 0x1403, 0, 5 ] ] ] );
		bare.context["drawArraysInstanced"]!( GL.TRIANGLES, 0, 3, 1 );
		bare.context["drawElementsInstanced"]!( GL.TRIANGLES, 3, 0x1403, 0, 1 );
		expect( [ bare.Calls( "drawArrays" ), bare.Calls( "drawElements" ) ] ).toEqual( [ [ [ GL.TRIANGLES, 0, 3 ] ], [ [ GL.TRIANGLES, 3, 0x1403, 0 ] ] ] );
		expect( () => bare.context["drawArraysInstanced"]!( GL.TRIANGLES, 0, 3, 2 ) ).toThrow( /instancing/u );
		expect( () => bare.context["drawElementsInstanced"]!( GL.TRIANGLES, 3, 0x1403, 0, 2 ) ).toThrow( /instancing/u );
		bare.context["vertexAttribDivisor"]!( 0, 0 );
		expect( () => bare.context["vertexAttribDivisor"]!( 0, 1 ) ).toThrow( /instancing/u );
	} );
} );

describe( "framebuffers", () => {
	it( "one binding; reads from the read one", () => {
		const { context, Calls, Clear } = Fake();
		const [ draw, read ] = [ { f: 1 }, { f: 2 } ];

		context["bindFramebuffer"]!( GL2.DRAW_FRAMEBUFFER, draw );
		context["bindFramebuffer"]!( GL2.READ_FRAMEBUFFER, read );
		expect( Calls( "bindFramebuffer" ) ).toEqual( [ [ GL.FRAMEBUFFER, draw ] ] );
		Clear();
		context["readPixels"]!( 0, 0, 1, 1, GL.RGBA, GL.UNSIGNED_BYTE, new Uint8Array( 4 ) );
		expect( Calls( "bindFramebuffer" ) ).toEqual( [ [ GL.FRAMEBUFFER, read ], [ GL.FRAMEBUFFER, draw ] ] );
		Clear();
		context["bindFramebuffer"]!( GL.FRAMEBUFFER, draw );
		context["readPixels"]!( 0, 0, 1, 1, GL.RGBA, GL.UNSIGNED_BYTE, new Uint8Array( 4 ) );
		expect( Calls( "bindFramebuffer" ) ).toEqual( [ [ GL.FRAMEBUFFER, draw ] ] );
		expect( () => context["readPixels"]!( 0, 0, 1, 1, GL.RGBA, GL.UNSIGNED_BYTE, 0 ) ).toThrow( /buffer/u );
		expect( () => context["readPixels"]!( 0, 0, 1, 1, GL.RGBA, GL.UNSIGNED_BYTE, new Uint8Array( 4 ), 0 ) ).toThrow( /buffer/u );
	} );

	it( "draw buffers through the extension; without it, the one there is", () => {
		const { context, Calls } = Fake();
		const bare = Fake( Bare ).context;

		context["drawBuffers"]!( [ GL.COLOR_ATTACHMENT0, GL.COLOR_ATTACHMENT1 ] );
		expect( Calls( "drawBuffersWEBGL" ) ).toEqual( [ [ [ GL.COLOR_ATTACHMENT0, GL.COLOR_ATTACHMENT1 ] ] ] );
		for ( const buffers of [ [], [ GL.BACK ], [ GL.COLOR_ATTACHMENT0 ] ] ) {
			bare["drawBuffers"]!( buffers );
		}
		expect( () => bare["drawBuffers"]!( [ GL.COLOR_ATTACHMENT1 ] ) ).toThrow( /draw buffers/u );
		expect( () => bare["drawBuffers"]!( [ GL.COLOR_ATTACHMENT0, GL.COLOR_ATTACHMENT1 ] ) ).toThrow( /draw buffers/u );
		bare["readBuffer"]!( GL.BACK );
		bare["readBuffer"]!( GL.COLOR_ATTACHMENT0 );
		expect( () => bare["readBuffer"]!( GL.COLOR_ATTACHMENT1 ) ).toThrow( /color attachment/u );
		expect( [ bare["invalidateFramebuffer"]!(), bare["invalidateSubFramebuffer"]!() ] ).toEqual( [ undefined, undefined ] );
	} );

	it( "renderbuffers of WebGL1's formats, never multisampled", () => {
		const { context, Calls } = Fake();

		context["renderbufferStorage"]!( GL.RENDERBUFFER, GL2.DEPTH_COMPONENT24, 4, 4 );
		context["renderbufferStorage"]!( GL.RENDERBUFFER, GL.DEPTH_COMPONENT16, 4, 4 );
		context["renderbufferStorageMultisample"]!( GL.RENDERBUFFER, 4, GL2.DEPTH24_STENCIL8, 4, 4 );
		context["renderbufferStorageMultisample"]!( GL.RENDERBUFFER, 4, GL.DEPTH_COMPONENT16, 4, 4 );
		expect( Calls( "renderbufferStorage" ).map( ( call ) => call[1] ) ).toEqual( [ GL.DEPTH_COMPONENT16, GL.DEPTH_COMPONENT16, GL.DEPTH_STENCIL, GL.DEPTH_COMPONENT16 ] );
	} );

	it( "clears one buffer with its value, then puts the clear value back", () => {
		const { context, calls, Clear } = Fake();

		context["clearColor"]!( 0.1, 0.2, 0.3, 1 );
		context["clearDepth"]!( 0.5 );
		context["clearStencil"]!( 2 );
		Clear();
		context["clearBufferfv"]!( GL.COLOR, 0, [ 1, 0, 0, 1 ] );
		context["clearBufferuiv"]!( GL.COLOR, 0, [ 0, 1, 0, 1 ] );
		context["clearBufferfv"]!( GL.DEPTH, 0, [ 1 ] );
		context["clearBufferiv"]!( GL.STENCIL, 0, [ 7 ] );
		context["clearBufferfi"]!( 0x84F9, 0, 1, 3 );
		expect( calls ).toEqual( [
			[ "clearColor", 1, 0, 0, 1 ], [ "clear", 0x4000 ], [ "clearColor", 0.1, 0.2, 0.3, 1 ],
			[ "clearColor", 0, 1, 0, 1 ], [ "clear", 0x4000 ], [ "clearColor", 0.1, 0.2, 0.3, 1 ],
			[ "clearDepth", 1 ], [ "clear", 0x0100 ], [ "clearDepth", 0.5 ],
			[ "clearStencil", 7 ], [ "clear", 0x0400 ], [ "clearStencil", 2 ],
			[ "clearDepth", 1 ], [ "clearStencil", 3 ], [ "clear", 0x0500 ], [ "clearDepth", 0.5 ], [ "clearStencil", 2 ],
		] );
	} );
} );

describe( "textures", () => {
	it( "storage as images of WebGL1's formats; a texture not a power of two clamped and without mipmaps", () => {
		const { context, Calls, Clear } = Fake();
		const texture = { t: 1 };

		context["activeTexture"]!( GL.TEXTURE0 + 1 );
		context["bindTexture"]!( GL.TEXTURE_2D, texture );
		context["texParameteri"]!( GL.TEXTURE_2D, GL.WRAP_S, GL.REPEAT );
		context["texParameteri"]!( GL.TEXTURE_2D, GL2.TEXTURE_WRAP_R, GL.REPEAT );
		context["texParameterf"]!( GL.TEXTURE_2D, GL.MIN, GL.LINEAR_MIPMAP_LINEAR );
		expect( Calls( "texParameteri" ) ).toEqual( [ [ GL.TEXTURE_2D, GL.WRAP_S, GL.REPEAT ], [ GL.TEXTURE_2D, GL.MIN, GL.LINEAR_MIPMAP_LINEAR ] ] );
		Clear();
		// not a power of two: its first level alone (WebGL1 has no mips for it)
		context["texStorage2D"]!( GL.TEXTURE_2D, 2, GL2.RGBA16F, 640, 400 );
		expect( Calls( "texImage2D" ) ).toEqual( [
			[ GL.TEXTURE_2D, 0, GL.RGBA, 640, 400, 0, GL.RGBA, GL.HALF_FLOAT_OES, null ],
		] );
		expect( Calls( "texParameteri" ) ).toEqual( [ [ GL.TEXTURE_2D, GL.WRAP_S, GL.CLAMP ], [ GL.TEXTURE_2D, GL.MIN, GL.LINEAR ] ] );
		Clear();
		context["texParameteri"]!( GL.TEXTURE_2D, GL.WRAP_T, GL.REPEAT );
		context["texParameteri"]!( GL.TEXTURE_2D, GL.MIN, GL.NEAREST_MIPMAP_NEAREST );
		context["texParameteri"]!( GL.TEXTURE_2D, GL.MIN, GL.NEAREST );
		context["texParameteri"]!( GL.TEXTURE_2D, GL.MAG, GL.LINEAR );
		context["texParameterf"]!( GL.TEXTURE_2D, GL.ANISOTROPY, 4 );
		context["generateMipmap"]!( GL.TEXTURE_2D );
		expect( Calls( "texParameteri" ).map( ( call ) => call[2] ) ).toEqual( [ GL.CLAMP, GL.NEAREST, GL.NEAREST, GL.LINEAR ] );
		expect( [ Calls( "texParameterf" ), Calls( "generateMipmap" ) ] ).toEqual( [ [ [ GL.TEXTURE_2D, GL.ANISOTROPY, 4 ] ], [] ] );
		// its further levels, given anyway: not uploaded
		Clear();
		context["texImage2D"]!( GL.TEXTURE_2D, 1, GL2.RGBA16F, 320, 200, 0, GL.RGBA, GL2.HALF_FLOAT, null );
		context["texSubImage2D"]!( GL.TEXTURE_2D, 1, 0, 0, 1, 1, GL.RGBA, GL2.HALF_FLOAT, new Uint16Array( 4 ) );
		context["compressedTexSubImage2D"]!( GL.TEXTURE_2D, 1, 0, 0, 4, 4, 0x83F0, new Uint8Array( 8 ) );
		expect( [ Calls( "texImage2D" ), Calls( "texSubImage2D" ), Calls( "compressedTexSubImage2D" ) ] ).toEqual( [ [], [], [] ] );
		// a power of two: as asked, mipmaps too
		Clear();
		context["texStorage2D"]!( GL.TEXTURE_2D, 2, GL.RGBA8, 256, 256 );
		expect( Calls( "texImage2D" ).map( ( call ) => call[3] ) ).toEqual( [ 256, 128 ] );
		context["texParameteri"]!( GL.TEXTURE_2D, GL.WRAP_S, GL.REPEAT );
		context["generateMipmap"]!( GL.TEXTURE_2D );
		expect( Calls( "texParameteri" ).at( -1 ) ).toEqual( [ GL.TEXTURE_2D, GL.WRAP_S, GL.REPEAT ] );
		expect( Calls( "generateMipmap" ) ).toHaveLength( 1 );
	} );

	it( "compressed storage: each level made when its data comes", () => {
		const { context, Calls } = Fake();
		const data = new Uint8Array( 16 );

		context["bindTexture"]!( GL.TEXTURE_2D, {} );
		for ( const format of [ 0x83F0, 0x8C4C, 0x8DBB, 0x8E8C, 0x8C00, 0x8D64, 0x9274, 0x93B0 ] ) {
			context["texStorage2D"]!( GL.TEXTURE_2D, 2, format, 8, 8 );
		}
		expect( Calls( "texImage2D" ) ).toEqual( [] );
		context["compressedTexSubImage2D"]!( GL.TEXTURE_2D, 0, 0, 0, 8, 8, 0x93B0, data, 4, 8 );
		context["compressedTexSubImage2D"]!( GL.TEXTURE_2D, 1, 0, 0, 4, 4, 0x93B0, data );
		context["compressedTexSubImage2D"]!( GL.TEXTURE_2D, 0, 4, 4, 4, 4, 0x93B0, data );
		context["compressedTexSubImage2D"]!( GL.TEXTURE_2D, 0, 0, 0, 4, 4, 0x83F0, data );
		expect( Calls( "compressedTexImage2D" ).map( ( call ) => [ call[1], ( call[6] as Uint8Array ).length ] ) ).toEqual( [ [ 0, 8 ], [ 1, 16 ] ] );
		expect( Calls( "compressedTexSubImage2D" ).map( ( call ) => call[2] ) ).toEqual( [ 4, 0 ] );
	} );

	it( "cube storage: six faces a level, their parameters through the cube", () => {
		const { context, Calls } = Fake();

		context["bindTexture"]!( GL.TEXTURE_CUBE_MAP, { cube: true } );
		context["texParameteri"]!( GL.TEXTURE_CUBE_MAP, GL.WRAP_S, GL.REPEAT );
		context["texStorage2D"]!( GL.TEXTURE_CUBE_MAP, 1, GL.RGBA8, 6, 6 );
		expect( Calls( "texImage2D" ).map( ( call ) => call[0] ) ).toEqual( [ 0, 1, 2, 3, 4, 5 ].map( ( face ) => GL.CUBE_X + face ) );
		expect( Calls( "texParameteri" ).at( -1 ) ).toEqual( [ GL.TEXTURE_CUBE_MAP, GL.WRAP_S, GL.CLAMP ] );
		context["texImage2D"]!( GL.CUBE_X + 2, 0, GL.RGBA8, 8, 8, 0, GL.RGBA, GL.UNSIGNED_BYTE, null );
		expect( Calls( "texParameteri" ).at( -1 ) ).toEqual( [ GL.TEXTURE_CUBE_MAP, GL.WRAP_S, GL.REPEAT ] );
	} );

	it( "images: WebGL2's sized formats and types as WebGL1's, two channels as four", () => {
		const { context, Calls, Clear } = Fake();
		const Last = () => Calls( "texImage2D" ).at( -1 )!;

		// nothing bound: made all the same, nothing to remember
		context["texParameteri"]!( GL.TEXTURE_2D, GL.WRAP_S, GL.REPEAT );
		context["texStorage2D"]!( GL.TEXTURE_2D, 1, GL.RGBA8, 3, 3 );
		context["generateMipmap"]!( GL.TEXTURE_2D );
		expect( Calls( "generateMipmap" ) ).toHaveLength( 1 );
		context["bindTexture"]!( GL.TEXTURE_2D, { t: 2 } );
		Clear();
		const image = { width: 4, height: 2 };

		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL.RGBA8, GL.RGBA, GL.UNSIGNED_BYTE, image );
		expect( Last() ).toEqual( [ GL.TEXTURE_2D, 0, GL.RGBA, GL.RGBA, GL.UNSIGNED_BYTE, image ] );
		context["texImage2D"]!( GL.TEXTURE_2D, 1, GL.RGBA, GL.RGBA, GL2.HALF_FLOAT, image );
		expect( Last() ).toEqual( [ GL.TEXTURE_2D, 1, GL.RGBA, GL.RGBA, GL.HALF_FLOAT_OES, image ] );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.RG8, 1, 2, 0, GL2.RG, GL.UNSIGNED_BYTE, new Uint8Array( [ 9, 9, 1, 2, 3, 4 ] ), 2 );
		expect( Last() ).toEqual( [ GL.TEXTURE_2D, 0, GL.RGBA, 1, 2, 0, GL.RGBA, GL.UNSIGNED_BYTE, new Uint8Array( [ 1, 2, 0, 255, 3, 4, 0, 255 ] ) ] );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.RG16F, 1, 1, 0, GL2.RG, GL2.HALF_FLOAT, new Uint16Array( [ 5, 6 ] ) );
		expect( Last()[8] ).toEqual( new Uint16Array( [ 5, 6, 0, 0x3C00 ] ) );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.RG32F, 1, 1, 0, GL2.RG, GL.FLOAT, new Float32Array( [ 5, 6 ] ) );
		expect( Last()[8] ).toEqual( new Float32Array( [ 5, 6, 0, 1 ] ) );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.RG, 1, 1, 0, GL2.RG, GL.UNSIGNED_BYTE, null );
		expect( Last().slice( 2, 9 ) ).toEqual( [ GL.RGBA, 1, 1, 0, GL.RGBA, GL.UNSIGNED_BYTE, null ] );
		context["texImage2D"]!( GL.TEXTURE_2D, 1, GL2.R8, 1, 1, 0, GL2.RED, GL.UNSIGNED_BYTE, new Uint8Array( [ 7 ] ) );
		expect( Last().slice( 2, 9 ) ).toEqual( [ GL.LUMINANCE, 1, 1, 0, GL.LUMINANCE, GL.UNSIGNED_BYTE, new Uint8Array( [ 7 ] ) ] );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.RED, 1, 1, 0, GL2.RED, GL2.HALF_FLOAT, null );
		expect( Last().slice( 2, 8 ) ).toEqual( [ GL.LUMINANCE, 1, 1, 0, GL.LUMINANCE, GL.HALF_FLOAT_OES ] );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL.LUMINANCE, 1, 1, 0, GL.LUMINANCE, GL.UNSIGNED_BYTE, null );
		expect( Last()[2] ).toBe( GL.LUMINANCE );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, 0x8056, 1, 1, 0, GL.RGBA, 0x8033, null );
		expect( Last().slice( 6, 8 ) ).toEqual( [ GL.RGBA, 0x8033 ] );
		expect( () => context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.RGBA8UI, 1, 1, 0, GL2.RGBA_INTEGER, GL.UNSIGNED_BYTE, null ) ).toThrow( /format/u );
		expect( () => context["texImage2D"]!( GL.TEXTURE_2D, 0, GL.DEPTH_STENCIL, 1, 1, 0, GL.DEPTH_STENCIL, GL2.FLOAT_32_UNSIGNED_INT_24_8_REV, null ) ).toThrow( /depth/u );
		expect( () => context["bindTexture"]!( GL2.TEXTURE_3D, {} ) ).toThrow( /3D/u );
	} );

	it( "sub-images into the format the texture was made with", () => {
		const { context, Calls } = Fake();
		const Last = () => Calls( "texSubImage2D" ).at( -1 )!;
		const image = { width: 1, height: 1 };

		context["texSubImage2D"]!( GL.TEXTURE_2D, 0, 0, 0, GL.RGBA, GL.UNSIGNED_BYTE, image );
		expect( Last() ).toEqual( [ GL.TEXTURE_2D, 0, 0, 0, GL.RGBA, GL.UNSIGNED_BYTE, image ] );
		context["bindTexture"]!( GL.TEXTURE_2D, { t: 3 } );
		context["texStorage2D"]!( GL.TEXTURE_2D, 1, GL2.SRGB8_ALPHA8, 2, 2 );
		context["texSubImage2D"]!( GL.TEXTURE_2D, 0, 0, 0, GL.RGBA, GL2.HALF_FLOAT, image );
		expect( Last() ).toEqual( [ GL.TEXTURE_2D, 0, 0, 0, GL.SRGB_ALPHA_EXT, GL.HALF_FLOAT_OES, image ] );
		context["texSubImage2D"]!( GL.TEXTURE_2D, 0, 1, 1, 1, 1, GL.RGBA, GL.UNSIGNED_BYTE, new Uint8Array( [ 0, 1, 2, 3, 4 ] ), 1 );
		expect( Last() ).toEqual( [ GL.TEXTURE_2D, 0, 1, 1, 1, 1, GL.SRGB_ALPHA_EXT, GL.UNSIGNED_BYTE, new Uint8Array( [ 1, 2, 3, 4 ] ) ] );
		context["texSubImage2D"]!( GL.TEXTURE_2D, 0, 0, 0, 1, 1, GL.RGBA, GL.UNSIGNED_BYTE, new Uint8Array( [ 5, 6, 7, 8 ] ) );
		expect( Last()[8] ).toEqual( new Uint8Array( [ 5, 6, 7, 8 ] ) );
		// packed: its type as the upload gives it, unsigned bytes without one
		context["texStorage2D"]!( GL.TEXTURE_2D, 1, 0x8056, 1, 1 );
		expect( Calls( "texImage2D" ).at( -1 )!.slice( 6, 8 ) ).toEqual( [ GL.RGBA, GL.UNSIGNED_BYTE ] );
		context["texStorage2D"]!( GL.TEXTURE_2D, 1, GL2.RG8, 1, 1 );
		context["texSubImage2D"]!( GL.TEXTURE_2D, 0, 0, 0, 1, 1, GL2.RG, GL.UNSIGNED_BYTE, new Uint8Array( [ 8, 9 ] ) );
		expect( Last()[8] ).toEqual( new Uint8Array( [ 8, 9, 0, 255 ] ) );
		context["texSubImage2D"]!( GL.TEXTURE_2D, 0, 0, 0, 1, 1, GL2.RG, GL.UNSIGNED_BYTE, new Uint8Array( [ 0, 0, 8, 9 ] ), 2 );
		expect( Last()[8] ).toEqual( new Uint8Array( [ 8, 9, 0, 255 ] ) );
		// without EXT_sRGB: plain RGBA
		const bare = Fake( Bare );

		bare.context["bindTexture"]!( GL.TEXTURE_2D, {} );
		bare.context["texStorage2D"]!( GL.TEXTURE_2D, 1, GL2.SRGB8_ALPHA8, 2, 2 );
		expect( bare.Calls( "texImage2D" )[0]!.slice( 2, 8 ) ).toEqual( [ GL.RGBA, 2, 2, 0, GL.RGBA, GL.UNSIGNED_BYTE ] );
	} );

	it( "float texels as bytes where the browser has no float textures", () => {
		const { context, Calls } = Fake( { Hide: [ "OES_texture_half_float", "OES_texture_float" ] } );
		const Last = ( name = "texImage2D" ) => Calls( name ).at( -1 )!;
		// half floats: 0, 1, 0.5, -2 (clamped), a tiny one, infinity, NaN
		const halves = new Uint16Array( [ 0x0000, 0x3C00, 0x3800, 0xC000, 0x0001, 0x7C00, 0x7E00 ] );

		context["bindTexture"]!( GL.TEXTURE_2D, {} );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.RGBA16F, 1, 1, 0, GL.RGBA, GL2.HALF_FLOAT, halves );
		expect( Last().slice( 6 ) ).toEqual( [ GL.RGBA, GL.UNSIGNED_BYTE, new Uint8Array( [ 0, 255, 128, 0, 0, 255, 0 ] ) ] );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.RGBA32F, 1, 1, 0, GL.RGBA, GL.FLOAT, new Float32Array( [ 0.25, 2 ] ) );
		expect( Last()[8] ).toEqual( new Uint8Array( [ 64, 255 ] ) );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.RGBA16F, 1, 1, 0, GL.RGBA, GL2.HALF_FLOAT, null );
		expect( Last().slice( 7 ) ).toEqual( [ GL.UNSIGNED_BYTE, null ] );
		context["texImage2D"]!( GL.TEXTURE_2D, 0, GL.RGBA, GL.RGBA, GL2.HALF_FLOAT, { width: 1, height: 1 } );
		expect( Last()[4] ).toBe( GL.UNSIGNED_BYTE );
		context["texStorage2D"]!( GL.TEXTURE_2D, 1, GL2.RGBA16F, 2, 2 );
		expect( Last()[7] ).toBe( GL.UNSIGNED_BYTE );
		context["texSubImage2D"]!( GL.TEXTURE_2D, 0, 0, 0, 1, 1, GL.RGBA, GL2.HALF_FLOAT, new Uint16Array( [ 0x3C00 ] ) );
		expect( Last( "texSubImage2D" ).slice( 7 ) ).toEqual( [ GL.UNSIGNED_BYTE, new Uint8Array( [ 255 ] ) ] );
		context["texSubImage2D"]!( GL.TEXTURE_2D, 0, 0, 0, GL.RGBA, GL.FLOAT, { width: 1, height: 1 } );
		expect( Last( "texSubImage2D" )[5] ).toBe( GL.UNSIGNED_BYTE );
		// asked for up front: a shader can use them only then
		expect( Calls( "getExtension" ).map( ( call ) => call[0] ) ).toEqual( expect.arrayContaining( [ "OES_standard_derivatives", "EXT_shader_texture_lod", "EXT_frag_depth" ] ) );
	} );

	it( "depth: a texture with WEBGL_depth_texture, else a renderbuffer where it is attached", () => {
		const { context, Calls } = Fake();
		const texture = { depth: 1 };

		context["bindTexture"]!( GL.TEXTURE_2D, texture );
		context["texStorage2D"]!( GL.TEXTURE_2D, 1, GL2.DEPTH_COMPONENT24, 4, 4 );
		context["framebufferTexture2D"]!( GL2.DRAW_FRAMEBUFFER, GL.DEPTH_ATTACHMENT, GL.TEXTURE_2D, texture, 0 );
		expect( Calls( "texImage2D" )[0] ).toEqual( [ GL.TEXTURE_2D, 0, GL.DEPTH_COMPONENT, 4, 4, 0, GL.DEPTH_COMPONENT, GL.UNSIGNED_INT, null ] );
		expect( Calls( "framebufferTexture2D" ) ).toEqual( [ [ GL.FRAMEBUFFER, GL.DEPTH_ATTACHMENT, GL.TEXTURE_2D, texture, 0 ] ] );
		const bare = Fake( Bare );
		const [ depth, stencil ] = [ { d: 1 }, { d: 2 } ];

		bare.context["bindTexture"]!( GL.TEXTURE_2D, depth );
		bare.context["texStorage2D"]!( GL.TEXTURE_2D, 1, GL2.DEPTH_COMPONENT24, 4, 4 );
		bare.context["bindTexture"]!( GL.TEXTURE_2D, stencil );
		bare.context["texImage2D"]!( GL.TEXTURE_2D, 0, GL2.DEPTH24_STENCIL8, 2, 2, 0, GL.DEPTH_STENCIL, GL2.UNSIGNED_INT_24_8, null );
		expect( bare.Calls( "texImage2D" ) ).toEqual( [] );
		bare.context["framebufferTexture2D"]!( GL.FRAMEBUFFER, GL.DEPTH_ATTACHMENT, GL.TEXTURE_2D, depth, 0 );
		bare.context["framebufferTexture2D"]!( GL.FRAMEBUFFER, GL.DEPTH_ATTACHMENT, GL.TEXTURE_2D, depth, 0 );
		bare.context["framebufferTexture2D"]!( GL.FRAMEBUFFER, 0x821A, GL.TEXTURE_2D, stencil, 0 );
		bare.context["framebufferTexture2D"]!( GL.FRAMEBUFFER, GL.COLOR_ATTACHMENT0, GL.TEXTURE_2D, null, 0 );
		expect( bare.Calls( "createRenderbuffer" ) ).toHaveLength( 2 );
		expect( bare.Calls( "renderbufferStorage" ) ).toEqual( [ [ GL.RENDERBUFFER, GL.DEPTH_COMPONENT16, 4, 4 ], [ GL.RENDERBUFFER, GL.DEPTH_STENCIL, 2, 2 ] ] );
		expect( bare.Calls( "framebufferRenderbuffer" ) ).toHaveLength( 3 );
		expect( bare.Calls( "framebufferTexture2D" ) ).toEqual( [ [ GL.FRAMEBUFFER, GL.COLOR_ATTACHMENT0, GL.TEXTURE_2D, null, 0 ] ] );
	} );
} );

describe( "what WebGL1 lacks", () => {
	it( "fences are always signalled", () => {
		const { context } = Fake();
		const fence = context["fenceSync"]!( GL2.SYNC_GPU_COMMANDS_COMPLETE, 0 );

		expect( [ context["getSyncParameter"]!( fence, GL2.SYNC_STATUS ), context["clientWaitSync"]!( fence, 0, 0 ) ] ).toEqual( [ GL2.SIGNALED, GL2.ALREADY_SIGNALED ] );
		expect( [ context["waitSync"]!( fence ), context["deleteSync"]!( fence ) ] ).toEqual( [ undefined, undefined ] );
	} );

	it( "the rest is refused by name", () => {
		const { context } = Fake();

		for ( const name of [ "blitFramebuffer", "getBufferSubData", "texImage3D", "texStorage3D", "texSubImage3D", "compressedTexSubImage3D", "copyTexSubImage3D", "framebufferTextureLayer", "createQuery", "beginTransformFeedback", "transformFeedbackVaryings" ] ) {
			expect( () => context[name]!() ).toThrow( Gl1Unsupported );
		}
		expect( new Gl1Unsupported( "x" ).message ).toBe( "WebGL1: x is not available" );
	} );
} );
