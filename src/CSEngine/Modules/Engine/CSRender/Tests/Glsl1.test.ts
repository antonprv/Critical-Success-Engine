/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Color, Mesh, MeshBasicNodeMaterial, MeshLambertNodeMaterial, WebGPURenderer } from "three/webgpu";
import GLSLNodeBuilder from "three/src/renderers/webgl-fallback/nodes/GLSLNodeBuilder.js";
import { CsScene, GenerateGlsl1 } from "../Source/Index";
import { ArrayReads, Glsl1NodeBuilder, GroupLayout, UboMember } from "../Source/WebGL1/Glsl1NodeBuilder";
import { WebGL1Renderer } from "../Source/WebGL1/WebGL1Renderer";

const Glsl3 = GLSLNodeBuilder.prototype as unknown as Record<string, ( ...args: unknown[] ) => string>;

function Glsl1( material: MeshBasicNodeMaterial | MeshLambertNodeMaterial ) {
	const scene = new CsScene();
	const mesh = new Mesh( new BoxGeometry(), material );

	scene.Scene.add( mesh );
	return GenerateGlsl1( mesh, scene.Scene, scene.Camera );
}

describe( "TSL to GLSL ES 1.00", () => {
	it( "Basic and Lambert, as for WebGL2, written for WebGL1", () => {
		const basic = Glsl1( CsScene.Unlit( { color: new Color( 0xff0000 ) } ) );
		const lambert = Glsl1( new MeshLambertNodeMaterial( { color: 0xff0000 } ) );

		for ( const { Vertex, Fragment } of [ basic, lambert ] ) {
			expect( Vertex ).not.toMatch( /#version|layout|\bin |\bout / );
			expect( Vertex ).toMatch( /^attribute vec3 position;$/m );
			expect( Vertex ).toMatch( /^\/\/ cse-ubo render \d+ - -$/m );
			expect( Fragment ).toMatch( /^#define fragColor gl_FragColor$/m );
		}
		expect( basic.Fragment ).not.toMatch( /irradiance/ );
		expect( lambert.Fragment ).toMatch( /irradiance = \( irradiance \+ mix\(/ );
		expect( lambert.Vertex ).toMatch( /^varying vec3 v_normalViewGeometry;$/m );
		expect( { basic, lambert } ).toMatchSnapshot();
	} );
} );

describe( "uniform groups as vec4 arrays", () => {
	const U = ( type: string, boundary: number, itemSize: number, name = type ) => ( { name, boundary, itemSize, getType: () => type } );

	it( "are laid out as three.js lays out its buffers", () => {
		// vec3, float, vec3, float, mat3, mat4: the object group of a Lambert mesh
		expect( GroupLayout( [ U( "vec3", 16, 3 ), U( "float", 4, 1 ), U( "vec3", 16, 3 ), U( "float", 4, 1 ), U( "mat3", 48, 12 ), U( "mat4", 64, 16 ) ] ) )
			.toEqual( { Offsets: [ 0, 3, 4, 7, 8, 20 ], Vec4s: 9 } );
		// a vec3 after a float moves to the next 16 bytes
		expect( GroupLayout( [ U( "float", 4, 1 ), U( "vec3", 16, 3 ) ] ) ).toEqual( { Offsets: [ 0, 4 ], Vec4s: 2 } );
		expect( GroupLayout( [ U( "float", 4, 1 ), U( "vec2", 8, 2 ) ] ) ).toEqual( { Offsets: [ 0, 2 ], Vec4s: 1 } );
	} );

	it( "read each type from the array", () => {
		const Read = ( offset: number, type: string ) => UboMember( "a", offset, type );

		expect( [ Read( 6, "float" ), Read( 1, "int" ), Read( 2, "uint" ), Read( 3, "bool" ) ] )
			.toEqual( [ "a[ 1 ].z", "int( a[ 0 ].y )", "int( a[ 0 ].z )", "bool( a[ 0 ].w )" ] );
		expect( [ Read( 2, "vec2" ), Read( 4, "ivec3" ), Read( 0, "uvec2" ), Read( 8, "bvec4" ), Read( 4, "vec4" ) ] )
			.toEqual( [ "a[ 0 ].zw", "ivec3( a[ 1 ].xyz )", "ivec2( a[ 0 ].xy )", "bvec4( a[ 2 ] )", "a[ 1 ]" ] );
		expect( [ Read( 0, "mat2" ), Read( 2, "mat2" ) ] ).toEqual( [ "mat2( a[ 0 ].xy, a[ 0 ].zw )", "mat2( a[ 0 ].zw, a[ 1 ].xy )" ] );
		expect( Read( 4, "mat3" ) ).toBe( "mat3( a[ 1 ].xyz, a[ 2 ].xyz, a[ 3 ].xyz )" );
		expect( Read( 0, "mat4" ) ).toBe( "mat4( a[ 0 ], a[ 1 ], a[ 2 ], a[ 3 ] )" );
		expect( () => Read( 0, "dmat4" ) ).toThrow( /dmat4/ );
	} );
} );

/** A builder, its GLSL ES 3.00 parts given by the test. */
function Builder( has: ( name: string ) => boolean = () => true ) {
	const renderer = new WebGPURenderer( { forceWebGL: true, canvas: { style: {}, width: 1, height: 1, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as HTMLCanvasElement } );
	const builder = new Glsl1NodeBuilder( new Mesh( new BoxGeometry(), new MeshBasicNodeMaterial() ), renderer ) as unknown as Record<string, ( ...args: unknown[] ) => string> & { renderer: unknown; uniformGroups: unknown; };

	builder.renderer = { backend: { extensions: { has } } };
	return builder;
}

const Parent = ( method: string, text: string ) => vi.spyOn( Glsl3, method ).mockReturnValue( text );

const Precisions = "precision highp float;\nprecision highp sampler2DArray;\nprecision highp samplerCubeShadow;";

describe( "the parts of a shader, a step down", () => {
	it( "attributes and varyings; integer ones refused", () => {
		const builder = Builder();

		Parent( "getAttributes", "layout( location = 0 ) in vec3 position;\nlayout( location = 1 ) in vec2 uv;\n" );
		expect( builder["getAttributes"]!( "vertex" ) ).toBe( "attribute vec3 position;\nattribute vec2 uv;\n" );
		Parent( "getAttributes", "layout( location = 0 ) in ivec2 ids;" );
		expect( () => builder["getAttributes"]!( "vertex" ) ).toThrow( /integer attributes/ );
		Parent( "getVaryings", "smooth centroid out vec3 a;\nin vec2 b;\nvec3 local;\n" );
		expect( builder["getVaryings"]!( "vertex" ) ).toBe( "varying vec3 a;\nvarying vec2 b;\nvec3 local;\n" );
		for ( const varying of [ "flat out int c;", "flat in uvec2 d;", "out ivec3 e;" ] ) {
			Parent( "getVaryings", varying );
			expect( () => builder["getVaryings"]!( "fragment" ) ).toThrow( /integer varyings/ );
		}
	} );

	it( "outputs: gl_FragColor, or gl_FragData with WEBGL_draw_buffers", () => {
		const builder = Builder();

		Parent( "getStructs", "\nlayout( location = 0 ) out vec4 fragColor;\n\n" );
		expect( builder["getStructs"]!( "fragment" ) ).toBe( "\n#define fragColor gl_FragColor\n\n" );
		Parent( "getStructs", "layout( location = 0 ) out vec4 color;\nlayout( location = 1 ) out vec4 normal;" );
		expect( builder["getStructs"]!( "fragment" ) ).toBe( "#define color gl_FragData[ 0 ]\n#define normal gl_FragData[ 1 ]" );
		Parent( "_getGLSLFragmentCode", `#version 300 es\n${ Precisions }\nvoid main() {}` );
		expect( builder["_getGLSLFragmentCode"]!( {} ) ).toMatch( /^#extension GL_EXT_draw_buffers : enable$/m );
		Parent( "getStructs", "layout( location = 0 ) out ivec4 ids;" );
		expect( () => builder["getStructs"]!( "fragment" ) ).toThrow( /ivec4 outputs/ );
	} );

	it( "reads texels by the texture's size as it is when built (bone and batch matrices)", () => {
		const builder = Builder( ( name ) => name !== "OES_texture_half_float" );
		const data = { image: { width: 8, height: 4 }, type: 1015 };

		expect( builder["generateTextureLoad"]!( data, "bones", "ivec2( x, y )", "0", null, null ) )
			.toBe( "texture( bones, ( vec2( ivec2( x, y ) ) + 0.5 ) / vec2( 8.0, 4.0 ) )" );
		expect( builder["generateTextureLoad"]!( data, "bones", "uv", null, null, null ) ).toMatch( /^texture\( bones/ );
		expect( builder["generateTextureLoad"]!( { ...data, isDepthTexture: true }, "depth", "uv", "2", null, null ) )
			.toBe( "textureLod( depth, ( vec2( uv ) + 0.5 ) / vec2( 8.0, 4.0 ), float( 2 ) ).x" );
		expect( builder["generateTextureSize"]!( data, "bones", "0" ) ).toBe( "ivec2( 8, 4 )" );
		expect( () => builder["generateTextureSize"]!( data, "bones", "1" ) ).toThrow( /mip level/ );
		expect( () => builder["generateTextureLoad"]!( null, "x", "uv", "0", null, null ) ).toThrow( /array textures/ );
		expect( () => builder["generateTextureLoad"]!( data, "x", "uv", "0", "1", null ) ).toThrow( /array textures/ );
		expect( () => builder["generateTextureLoad"]!( data, "x", "uv", "0", null, "ivec2( 1 )" ) ).toThrow( /offset/ );
		expect( () => builder["generateTextureLoad"]!( { ...data, type: 1016 }, "x", "uv", "0", null, null ) ).toThrow( /float data textures \(OES_texture_half_float\)/ );
		// 8-bit data needs nothing
		expect( builder["generateTextureLoad"]!( { ...data, type: 1009 }, "x", "uv", "0", null, null ) ).toMatch( /^texture\(/ );
	} );

	it( "a vertex index by attribute, no instance index, a draw index by uniform", () => {
		const builder = Builder();

		const attribute = vi.fn( ( name: string ) => ( { name } ) );

		builder["getAttribute"] = attribute as never;
		// (three.js's full-screen triangle has the attribute: CSE)
		expect( builder["getVertexIndex"]!() ).toBe( "int( cse_vertexIndex )" );
		expect( attribute ).toHaveBeenCalledWith( "cse_vertexIndex", "float" );
		expect( () => builder["getInstanceIndex"]!() ).toThrow( /instance index/ );
		// a BatchedMesh's draw: the uniform three.js sets per draw (no WEBGL_multi_draw)
		expect( Builder( ( name ) => name !== "WEBGL_multi_draw" )["getDrawIndex"]!() ).toBe( "nodeUniformDrawId" );
		// no uniform buffers: an InstancedMesh's matrices come as attributes
		expect( builder["getUniformBufferLimit"]!() ).toBe( 0 );
	} );

	it( "a group's integers named in its line", () => {
		const builder = Builder();
		const U = ( name: string, type: string, boundary: number, itemSize: number ) => ( { name, boundary, itemSize, getType: () => type } );

		builder.uniformGroups = { g: { uniforms: [ U( "f", "float", 4, 1 ), U( "i", "int", 4, 1 ), U( "u", "uvec2", 8, 2 ), U( "v", "ivec3", 16, 3 ), U( "c", "color", 16, 3 ) ] } };
		expect( builder["_getGLSLUniformStruct"]!( "g" ) ).toBe( [
			"",
			"// cse-ubo g 3 1,4,5,6 2,3",
			"uniform vec4 cse_ubo_g[ 3 ];",
			"#define f cse_ubo_g[ 0 ].x",
			"#define i int( cse_ubo_g[ 0 ].y )",
			"#define u ivec2( cse_ubo_g[ 0 ].zw )",
			"#define v ivec3( cse_ubo_g[ 1 ].xyz )",
			"#define c cse_ubo_g[ 2 ].xyz",
		].join( "\n" ) );
	} );
} );

describe( "arrays, a step down", () => {
	it( "a uniform array (a NodeBuffer block of vec4) as a vec4 array uploaded as a block", () => {
		const builder = Builder();

		Parent( "getUniforms", "uniform NodeBuffer_nodeUniform3 {\n\tvec4 nodeUniform3[5];\n};\nuniform sampler2D map;" );
		expect( builder["getUniforms"]!( "fragment" ) ).toBe( [
			"// cse-ubo NodeBuffer_nodeUniform3 5 - -",
			"uniform vec4 cse_ubo_NodeBuffer_nodeUniform3[ 5 ];",
			"#define nodeUniform3 cse_ubo_NodeBuffer_nodeUniform3",
			"uniform sampler2D map;",
		].join( "\n" ) );
		for ( const block of [ "uniform NodeBuffer_m {\n\tmat4 m[2];\n};", "uniform highp NodeBuffer_u {\n\tvec4 u[];\n};" ] ) {
			Parent( "getUniforms", block );
			expect( () => builder["getUniforms"]!( "vertex" ) ).toThrow( /uniform arrays of/ );
		}
	} );

	it( "a constant array read at an index as a choice by the index", () => {
		expect( ArrayReads( "x = float[ 3 ]( -1.0, f( a, b ), 3.0 )[ int( i ) ];" ) )
			.toBe( "x = ( ( int( i ) ) == 0 ? -1.0 : ( ( int( i ) ) == 1 ? f( a, b ) : 3.0 ) );" );
		expect( ArrayReads( "y = vec2[2]( v[ 0 ], w ) [ k ] + z;" ) ).toBe( "y = ( ( k ) == 0 ? v[ 0 ] : w ) + z;" );
		expect( ArrayReads( "nothing to do" ) ).toBe( "nothing to do" );
		expect( () => ArrayReads( "float[ 2 ]( 1.0, 2.0 );" ) ).toThrow( /array constructors/ );
		expect( () => ArrayReads( "float[ 2 ]( 1.0, 2.0" ) ).toThrow( /unbalanced/ );
	} );
} );

describe( "a whole shader, a step down", () => {
	const Fragment = `#version 300 es
// extensions
${ Precisions }
uniform samplerCube env;
uniform highp sampler2D map;
void main() {
	uint a = 3u;
	uvec2 b = uvec2( 1u );
	vec4 c = texture( map, uv ) + texture( env, dir ) + textureLod( map, uv, 1.0 ) + textureGrad( env, dir, dx, dy );
	float d = dFdx( x ) + round( x ) + trunc( x ) + float( isnan( x ) );
	mat3 m = transpose( inverse( n ) );
	gl_FragDepth = 1.0;
}`;

	it( "fragment: its samplers by name, the extensions it needs, the functions written out", () => {
		const builder = Builder();

		Parent( "_getGLSLFragmentCode", Fragment );
		const code = builder["_getGLSLFragmentCode"]!( {} );

		expect( code.split( "\n" ).slice( 0, 3 ) ).toEqual( [
			"#extension GL_EXT_shader_texture_lod : enable",
			"#extension GL_OES_standard_derivatives : enable",
			"#extension GL_EXT_frag_depth : enable",
		] );
		expect( code ).not.toMatch( /#version|samplerCubeShadow|\buint\b|uvec|\du\b/ );
		expect( code ).toMatch( /^#ifdef GL_FRAGMENT_PRECISION_HIGH$/m );
		expect( code ).toContain( "int a = 3;" );
		expect( code ).toContain( "ivec2 b = ivec2( 1 );" );
		expect( code ).toContain( "texture2D( map, uv ) + textureCube( env, dir ) + texture2DLodEXT( map, uv, 1.0 ) + textureCubeGradEXT( env, dir, dx, dy )" );
		expect( code ).toContain( "gl_FragDepthEXT = 1.0;" );
		for ( const polyfill of [ "#define round(", "#define trunc(", "#define isnan(", "mat3 transpose(", "mat4 transpose(", "mat3 inverse(" ] ) {
			expect( code ).toContain( polyfill );
		}
	} );

	it( "vertex: mip levels without the extension; no gradients", () => {
		const builder = Builder();

		Parent( "_getGLSLVertexCode", `#version 300 es\n${ Precisions }\nuniform samplerCube env;\nvoid main() { gl_Position = textureLod( env, dir, 0.0 ); }` );
		const code = builder["_getGLSLVertexCode"]!( {} );

		expect( code.startsWith( "precision highp float;\nprecision highp int;" ) ).toBe( true );
		expect( code ).toContain( "textureCubeLod( env, dir, 0.0 )" );
		Parent( "_getGLSLVertexCode", "void main() { x = textureGrad( map, uv, dx, dy ); }" );
		expect( () => builder["_getGLSLVertexCode"]!( {} ) ).toThrow( /gradient/ );
	} );

	it( "refuses what WebGL1 can't write, and what the context lacks", () => {
		const builder = Builder();

		for ( const [ code, what ] of [
			[ "x = texelFetch( map, ivec2( 0 ), 0 );", /texelFetch/ ],
			[ "x = floatBitsToInt( y );", /bit casts/ ],
			[ "y = packHalf2x16( v );", /bit casts/ ],
			[ "uniform sampler2DArray layers;", /array/ ],
		] as const ) {
			Parent( "_getGLSLFragmentCode", code );
			expect( () => builder["_getGLSLFragmentCode"]!( {} ) ).toThrow( what );
		}
		const lacking = Builder( ( name ) => name !== "OES_standard_derivatives" );

		Parent( "_getGLSLFragmentCode", "void main() { x = textureLod( map, uv, 1.0 ); }" );
		expect( () => Builder( ( name ) => name !== "EXT_shader_texture_lod" )["_getGLSLFragmentCode"]!( {} ) ).toThrow( /mip level \(EXT_shader_texture_lod\)/ );
		// no derivatives: zero (a surface's roughness alone, not the geometry's)
		Parent( "_getGLSLFragmentCode", `${ Precisions }
void main() { x = dFdx( y ) + dFdy( y ) + fwidth( y ); }` );
		const flat = lacking["_getGLSLFragmentCode"]!( {} );

		expect( flat ).not.toContain( "#extension" );
		expect( flat ).toContain( "#define dFdx( x ) ( ( x ) * 0.0 )" );
		expect( flat ).toContain( "#define fwidth( x ) ( ( x ) * 0.0 )" );
	} );
} );

describe( "three.js's renderer on WebGL1", () => {
	it( "builds GLSL ES 1.00", () => {
		const renderer = new WebGL1Renderer( { canvas: { style: {}, width: 1, height: 1, addEventListener: () => undefined, removeEventListener: () => undefined } } );
		const backend = ( renderer as unknown as { backend: { createNodeBuilder( object: unknown, renderer: unknown ): unknown; }; } ).backend;

		expect( renderer.isWebGPURenderer ).toBe( true );
		expect( backend.createNodeBuilder( new Mesh( new BoxGeometry(), new MeshBasicNodeMaterial() ), renderer ) ).toBeInstanceOf( Glsl1NodeBuilder );
	} );
} );
