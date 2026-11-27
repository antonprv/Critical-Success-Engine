/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, DoubleSide, FrontSide, InstancedMesh, Matrix4, Mesh, MeshLambertNodeMaterial, Quaternion, Scene, Vector3 } from "three/webgpu";
import { CsInstances, CsRenderer, CsScene, type RendererLike } from "../Source/Index";

const Matrix = ( mesh: InstancedMesh, slot: number ) => Array.from( mesh.instanceMatrix.array.slice( slot * 16, slot * 16 + 16 ) );

describe( "a pool of instances", () => {
	it( "draws entities of one shape as one mesh: a pose and a colour each", () => {
		const scene = new Scene();
		const pool = new CsInstances( scene, new BoxGeometry(), new MeshLambertNodeMaterial() );
		const turn = new Quaternion().setFromAxisAngle( new Vector3( 0, 1, 0 ), Math.PI / 2 );

		expect( pool.Add( 10, [ 1, 2, 3, 0, 0, 0, 1 ], [ 1, 0, 0 ] ) ).toBe( 0 );
		expect( pool.Add( 20, [ 4, 5, 6, turn.x, turn.y, turn.z, turn.w ], [ 0.5, 0.5, 0.5 ] ) ).toBe( 1 );
		const mesh = pool.Mesh;

		expect( scene.children ).toEqual( [ mesh ] );
		expect( [ pool.Count, mesh.frustumCulled, mesh.castShadow ] ).toEqual( [ 2, false, true ] );
		const expected = new Matrix4().compose( new Vector3( 4, 5, 6 ), turn, new Vector3( 1, 1, 1 ) )
			.toArray();

		Matrix( mesh, 1 ).forEach( ( v, i ) => expect( v ).toBeCloseTo( expected[i]! ) );
		expect( Matrix( mesh, 0 ).slice( 12 ) ).toEqual( [ 1, 2, 3, 1 ] );
		// colours sRGB in, linear in the mesh
		expect( mesh.instanceColor!.array[3] ).toBeCloseTo( 0.214, 3 );
		expect( pool.Describe( 1 ) ).toEqual( { Position: [ 4, 5, 6 ], Rotation: [ turn.x, turn.y, turn.z, turn.w ], Color: [ 0.5, 0.5, 0.5 ], Visible: true } );
		const [ matrices, colors ] = [ mesh.instanceMatrix.version, mesh.instanceColor!.version ];

		pool.Flush();
		pool.Flush();
		expect( [ mesh.count, mesh.instanceMatrix.version - matrices, mesh.instanceColor!.version - colors ] ).toEqual( [ 2, 1, 1 ] );
	} );

	it( "sends the GPU only what changed: the slots moved (a range), the colours if they did; nothing for a pose as it was", () => {
		const scene = new Scene();
		const pool = new CsInstances( scene, new BoxGeometry(), new MeshLambertNodeMaterial(), 4 );

		for ( let i = 0; i < 4; i++ ) {
			pool.Add( i, [ i, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] );
		}
		pool.Flush();
		const mesh = pool.Mesh;
		const [ matrices, colors ] = [ mesh.instanceMatrix.version, mesh.instanceColor!.version ];

		// the same poses: nothing
		for ( let i = 0; i < 4; i++ ) {
			pool.SetPose( i, i, 0, 0, 0, 0, 0, 1 );
		}
		pool.Flush();
		expect( [ mesh.instanceMatrix.version, mesh.instanceColor!.version ] ).toEqual( [ matrices, colors ] );
		// two moved: their range alone, the colours not
		pool.SetPose( 1, 9, 0, 0, 0, 0, 0, 1 );
		pool.SetPose( 2, 9, 1, 0, 0, 0, 0, 1 );
		pool.Flush();
		expect( mesh.instanceMatrix.updateRanges ).toEqual( [ { start: 16, count: 32 } ] );
		expect( [ mesh.instanceMatrix.version - matrices, mesh.instanceColor!.version - colors ] ).toEqual( [ 1, 0 ] );
		// the backend clears the ranges after an upload: the one range stays, the same object, set anew by the next Flush
		const range = mesh.instanceMatrix.updateRanges[0];

		mesh.instanceMatrix.clearUpdateRanges();
		expect( mesh.instanceMatrix.updateRanges ).toEqual( [ { start: 16, count: 32 } ] );
		pool.SetPose( 0, 5, 0, 0, 0, 0, 0, 1 );
		pool.Flush();
		expect( mesh.instanceMatrix.updateRanges[0] ).toBe( range );
		expect( range ).toEqual( { start: 0, count: 16 } );
		// a colour alone: the colours, not the matrices
		const moved = mesh.instanceMatrix.version;

		pool.SetColor( 0, [ 1, 0, 0 ] );
		pool.Flush();
		expect( [ mesh.instanceMatrix.version - moved, mesh.instanceColor!.version - colors ] ).toEqual( [ 0, 1 ] );
		// a new slot in a removed one's place, at the pose it had: written all the same
		pool.SetVisible( 3, false );
		pool.Remove( 3 );
		pool.Add( 7, [ 3, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] );
		expect( Matrix( mesh, 3 ).slice( 12 ) ).toEqual( [ 3, 0, 0, 1 ] );
		// grown: a new buffer, all of it sent
		pool.Add( 8, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] );
		pool.Flush();
		expect( pool.Mesh.instanceMatrix.updateRanges ).toEqual( [ { start: 0, count: 8 * 16 } ] );
	} );

	it( "hides an instance at no size, its pose kept; moves the last into a removed slot", () => {
		const scene = new Scene();
		const pool = new CsInstances( scene, new BoxGeometry(), new MeshLambertNodeMaterial() );

		pool.Add( 1, [ 1, 0, 0, 0, 0, 0, 1 ], [ 1, 0, 0 ] );
		pool.Add( 2, [ 2, 0, 0, 0, 0, 0, 1 ], [ 0, 1, 0 ] );
		pool.Add( 3, [ 3, 0, 0, 0, 0, 0, 1 ], [ 0, 0, 1 ] );
		pool.SetVisible( 1, false );
		expect( Matrix( pool.Mesh, 1 ).every( ( v ) => v === 0 ) ).toBe( true );
		pool.SetPose( 1, 5, 0, 0, 0, 0, 0, 1 );
		expect( Matrix( pool.Mesh, 1 ).every( ( v ) => v === 0 ) ).toBe( true );
		pool.SetVisible( 1, true );
		expect( Matrix( pool.Mesh, 1 )[12] ).toBe( 5 );
		pool.SetVisible( 2, false );
		// the last (hidden, blue) takes slot 0
		expect( pool.Remove( 0 ) ).toBe( 3 );
		expect( pool.Describe( 0 ) ).toEqual( { Position: [ 3, 0, 0 ], Rotation: [ 0, 0, 0, 1 ], Color: [ 0, 0, 1 ], Visible: false } );
		expect( Matrix( pool.Mesh, 0 ).every( ( v ) => v === 0 ) ).toBe( true );
		expect( pool.Remove( 1 ) ).toBeNull();
		pool.Flush();
		expect( [ pool.Count, pool.Mesh.count ] ).toEqual( [ 1, 1 ] );
		pool.Dispose();
		expect( scene.children ).toEqual( [] );
	} );

	it( "grows: a mesh with twice the room takes the old one's place", () => {
		const scene = new Scene();
		const pool = new CsInstances( scene, new BoxGeometry(), new MeshLambertNodeMaterial(), 2 );
		const first = pool.Mesh;
		const dispose = vi.spyOn( first, "dispose" );

		for ( let i = 0; i < 5; i++ ) {
			pool.Add( i, [ i, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ] );
		}
		expect( [ pool.Mesh === first, scene.children.length, scene.children[0] === pool.Mesh, dispose.mock.calls.length ] ).toEqual( [ false, 1, true, 1 ] );
		expect( [ pool.Mesh.instanceMatrix.count, Matrix( pool.Mesh, 4 )[12], pool.Describe( 1 ).Position[0] ] ).toEqual( [ 8, 4, 1 ] );
	} );
} );

describe( "the scene's helpers for pools", () => {
	it( "shapes, a lit white material, sphere segments by size", () => {
		expect( CsScene.Shaped( { Kind: "Box", Size: [ 1, 2, 3 ] } ) ).toBeInstanceOf( BoxGeometry );
		expect( CsScene.Lit().color.toArray() ).toEqual( [ 1, 1, 1 ] );
		expect( [ CsScene.SphereSegments( 0.1 ), CsScene.SphereSegments( 1 ), CsScene.SphereSegments( 5 ) ] ).toEqual( [ 8, 12, 24 ] );
	} );

	it( "a triangle soup: flat, both sides drawn if asked", () => {
		const scene = new CsScene();

		scene.Spawn(
			1,
			{ Kind: "Triangles", Vertices: [ 0, 0, 0, 1, 0, 0, 0, 0, 1 ] },
			[ 0, 0, 0, 0, 0, 0, 1 ],
			[ 1, 1, 1 ],
			"Lambert",
			{ DoubleSided: true, Wireframe: true },
		);
		scene.Spawn( 2, { Kind: "Triangles", Vertices: [ 0, 0, 0, 1, 0, 0, 0, 0, 1 ] }, [ 0, 0, 0, 0, 0, 0, 1 ], [ 1, 1, 1 ], "Lambert", { DoubleSided: false } );
		const [ both, front ] = scene.Scene.children.filter( ( c ) => c instanceof Mesh ) as Mesh[];
		const normal = both!.geometry.getAttribute( "normal" );

		expect( [ normal.getX( 0 ), Math.abs( normal.getY( 0 ) ), normal.getZ( 0 ) ] ).toEqual( [ 0, 1, 0 ] );
		expect( [ ( both!.material as MeshLambertNodeMaterial ).side, ( front!.material as MeshLambertNodeMaterial ).side ] ).toEqual( [ DoubleSide, FrontSide ] );
		expect( [
			( both!.material as MeshLambertNodeMaterial ).wireframe,
			( front!.material as MeshLambertNodeMaterial ).wireframe,
		] ).toEqual( [ true, false ] );
	} );
} );

describe( "FXAA, and what runs before a frame", () => {
	const Three = () => ( {
		init: vi.fn( async () => undefined ), setPixelRatio: vi.fn(), setSize: vi.fn(), render: vi.fn(),
		compileAsync: vi.fn( async () => undefined ), dispose: vi.fn(), shadowMap: { enabled: false },
		info: { render: { drawCalls: 0, triangles: 0 } }, backend: {},
	} satisfies RendererLike );

	it( "draws a scene through its pipeline (made once), let go of with the renderer", async () => {
		const three = Three();
		const pipeline = { render: vi.fn(), dispose: vi.fn() };
		const MakePipeline = vi.fn( () => pipeline );
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Fxaa: true, Make: () => three, MakePipeline } );
		const scene = new CsScene();
		const before = vi.fn();

		scene.BeforeRender.push( before );
		renderer.Render( scene );
		renderer.Render( scene );
		expect( [ MakePipeline.mock.calls.length, pipeline.render.mock.calls.length, three.render.mock.calls.length, before.mock.calls.length ] ).toEqual( [ 1, 2, 0, 2 ] );
		renderer.Dispose();
		expect( pipeline.dispose ).toHaveBeenCalled();
	} );

	it( "is three.js's RenderPipeline by default (it needs a GPU to draw)", async () => {
		const renderer = await CsRenderer.Create( { getContext: () => ( {} ) } as unknown as OffscreenCanvas, { Backend: "webgl2", Fxaa: true, Make: () => Three() } );

		expect( () => renderer.Render( new CsScene() ) ).toThrow();
	} );
} );
