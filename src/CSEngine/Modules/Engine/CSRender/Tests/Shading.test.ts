/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Color, Group, Mesh, MeshBasicNodeMaterial, MeshLambertNodeMaterial } from "three/webgpu";
import { CsRenderer, CsScene, type CsShading, GenerateGlsl, GenerateWgsl, type RendererLike } from "../Source/Index";

/** The shaders a material compiles to, in the scene CSRender draws (its sky light and sun). */
function Glsl( material: MeshBasicNodeMaterial | MeshLambertNodeMaterial ) {
	const scene = new CsScene();
	const mesh = new Mesh( new BoxGeometry(), material );

	scene.Scene.add( mesh );
	return GenerateGlsl( mesh, scene.Scene, scene.Camera );
}

describe( "TSL to GLSL ES 3.00", () => {
	it( "Basic: the colour as it is - no lights in its shader", () => {
		const { Vertex, Fragment } = Glsl( CsScene.Unlit( { color: new Color( 0xff0000 ) } ) );

		expect( Vertex.startsWith( "#version 300 es" ) ).toBe( true );
		expect( Fragment ).not.toMatch( /irradiance|outgoingLight/ );
		expect( { Vertex, Fragment } ).toMatchSnapshot();
	} );

	it( "Lambert: lit by the sky light and the sun", () => {
		const { Vertex, Fragment } = Glsl( new MeshLambertNodeMaterial( { color: 0xff0000 } ) );

		expect( Vertex.startsWith( "#version 300 es" ) ).toBe( true );
		// the sky light (hemisphere: a mix by the normal) and the sun add up
		expect( Fragment ).toMatch( /irradiance = \( irradiance \+ mix\(/ );
		expect( Fragment ).toMatch( /outgoingLight = \( totalDiffuse \+ totalSpecular \)/ );
		expect( { Vertex, Fragment } ).toMatchSnapshot();
	} );
} );

describe( "the same TSL to WGSL (WebGPU)", () => {
	it( "Basic and Lambert, as for WebGL2: the light only in Lambert", () => {
		const Wgsl = ( material: MeshBasicNodeMaterial | MeshLambertNodeMaterial ) => {
			const scene = new CsScene();
			const mesh = new Mesh( new BoxGeometry(), material );

			scene.Scene.add( mesh );
			return GenerateWgsl( mesh, scene.Scene, scene.Camera );
		};
		const basic = Wgsl( CsScene.Unlit( { color: new Color( 0xff0000 ) } ) );
		const lambert = Wgsl( new MeshLambertNodeMaterial( { color: 0xff0000 } ) );

		for ( const { Vertex, Fragment } of [ basic, lambert ] ) {
			expect( Vertex ).toMatch( /@vertex/ );
			expect( Fragment ).toMatch( /@fragment/ );
		}
		expect( basic.Fragment ).not.toMatch( /irradiance/ );
		expect( lambert.Fragment ).toMatch( /irradiance = \( irradiance \+ mix\(/ );
		expect( { basic, lambert } ).toMatchSnapshot();
	} );
} );

describe( "a new mesh's shader", () => {
	it( "compiles while the mesh is drawn with the fallback, one at a time; then it gets its own", async () => {
		const done: ( ( ok: boolean ) => void )[] = [];
		const compiled: Mesh[] = [];
		const scene = new CsScene( {
			Compile: ( mesh ) => new Promise<void>( ( resolve, reject ) => {
				compiled.push( mesh );
				done.push( ( ok ) => ( ok ? resolve() : reject( new Error( "lost" ) ) ) );
			} ),
		} );

		scene.Spawn( 1, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ] );
		scene.Spawn( 2, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 0, 0, 0, 0, 0, 0, 1 ], undefined, "Basic" );
		scene.Spawn( 3, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		const box = scene.Scene.children.find( ( c ) => c instanceof Mesh ) as Mesh;

		expect( [ box.material, scene.Ready( 1 ), scene.Ready( 2 ) ] ).toEqual( [ scene.Fallback, false, false ] );
		// one compile at a time (three.js's compileAsync can't run two at once)
		await vi.waitFor( () => expect( compiled ).toHaveLength( 1 ) );
		expect( compiled[0]!.material ).toBeInstanceOf( MeshLambertNodeMaterial );
		// the colour goes to its own material at once
		scene.SetColor( 1, [ 0, 1, 0 ] );
		expect( ( compiled[0]!.material as MeshLambertNodeMaterial ).color.toArray() ).toEqual( [ 0, 1, 0 ] );
		done[0]!( true );
		await vi.waitFor( () => expect( scene.Ready( 1 ) ).toBe( true ) );
		expect( box.material ).toBe( compiled[0]!.material );
		await vi.waitFor( () => expect( compiled ).toHaveLength( 2 ) );
		expect( compiled[1]!.material ).toBeInstanceOf( MeshBasicNodeMaterial );
		// gone before its shader was ready: nothing to swap
		scene.Remove( 2 );
		done[1]!( true );
		await vi.waitFor( () => expect( compiled ).toHaveLength( 3 ) );
		expect( scene.Has( 2 ) ).toBe( false );
		// a compile that fails: the material all the same (it compiles when drawn)
		done[2]!( false );
		await scene.Compiled;
		expect( scene.Ready( 3 ) ).toBe( true );
		// a shading added (an SDF world's): the materials changed compile
		// again while drawn with the fallback; a model (a group) is drawn on,
		// an entity still waiting keeps waiting for its compile alone
		scene.SpawnModel( 4, { Root: new Group().add( new Mesh( new BoxGeometry(), new MeshLambertNodeMaterial() ) ), Animations: [] }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		scene.Spawn( 5, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		scene.AddShading( { Apply: () => undefined, Remove: () => undefined } as unknown as CsShading );
		expect( [ box.material, scene.Ready( 1 ), scene.Ready( 3 ) ] ).toEqual( [ scene.Fallback, false, false ] );
		for ( let i = 3; i < 6; i++ ) {
			await vi.waitFor( () => expect( compiled.length ).toBeGreaterThan( i ) );
			done[i]!( true );
		}
		await scene.Compiled;
		expect( [ box.material, scene.Ready( 1 ), scene.Ready( 3 ), scene.Ready( 5 ) ] ).toEqual( [ compiled[0]!.material, true, true, true ] );
	} );

	it( "is compiled by the renderer, for the scene's camera", async () => {
		const three = {
			init: vi.fn( async () => undefined ), setPixelRatio: vi.fn(), setSize: vi.fn(), render: vi.fn(),
			compileAsync: vi.fn( async () => undefined ), dispose: vi.fn(), shadowMap: { enabled: false },
			info: { render: { drawCalls: 0, triangles: 0 } }, backend: {},
			_pipelines: {
				asyncPipelines: false,
				whenReady: vi.fn( async (): Promise<void> => undefined ),
			},
		} satisfies RendererLike;
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Make: () => three } );
		const scene = new CsScene();
		const mesh = new Mesh();

		await renderer.Compile( mesh, scene );
		expect( three.compileAsync ).toHaveBeenCalledWith( mesh, scene.Camera, scene.Scene );
		let fail!: ( error: Error ) => void;

		three.compileAsync.mockImplementationOnce( () => new Promise<undefined>( ( _, reject ) => {
			fail = reject;
		} ) );
		const first = renderer.Compile( mesh, scene );
		const rejected = expect( first ).rejects.toThrow( "bad variant" );
		const second = renderer.Compile( mesh, scene );

		await vi.waitFor( () => expect( three.compileAsync ).toHaveBeenCalledTimes( 2 ) );
		expect( three.compileAsync ).toHaveBeenCalledTimes( 2 );
		fail( new Error( "bad variant" ) );
		await rejected;
		await second;
		expect( three.compileAsync ).toHaveBeenCalledTimes( 3 );
		const prepare = vi.fn();

		scene.BeforeRender.push( prepare );
		await renderer.Compile( mesh, scene );
		expect( prepare ).toHaveBeenCalledOnce();
		await renderer.Compile( scene.Scene, scene );
		expect( prepare ).toHaveBeenCalledTimes( 2 );
		expect( three.compileAsync ).toHaveBeenLastCalledWith( scene.Scene, scene.Camera, scene.Scene );
		let finish!: () => void;
		let ready = false;
		const previous = three._pipelines.whenReady.mock.calls.length;

		three._pipelines.whenReady.mockImplementationOnce(
			() => new Promise<void>( ( resolve ) => ( finish = resolve ) ),
		);
		const warming = renderer.Compile( mesh, scene ).then( () => ( ready = true ) );

		await vi.waitFor( () => expect( three._pipelines.whenReady )
			.toHaveBeenCalledTimes( previous + 1 ) );
		expect( ready ).toBe( false );
		finish();
		await warming;
		expect( ready ).toBe( true );
	} );
} );
