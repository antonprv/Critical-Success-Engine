/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BatchedMesh, InstancedBufferAttribute, Mesh, OrthographicCamera, PerspectiveCamera, Scene } from "three/webgpu";
import { CsScene, GenerateGlsl, GenerateWgsl } from "@cse/render";
import { CsSdfPointCloud } from "../Source/Csr/CsSdfPoints";
import { CsDefaultPalette, CsSdfMeshLayer, CsSdfRenderReceiver } from "../Source/Csr/Index";
import type { SdfChunk, SdfChunkSource } from "../Source/Mesh/MeshChunks";
import { ReorientVolume } from "../Source/Engine/SdfVolumeData";

/** sRGB to linear, as three.js has it. */
const Linear = ( c: number ) => ( c < 0.04045 ? c * 0.0773993808 : ( c * 0.9478672986 + 0.0521327014 ) ** 2.4 );

/** A chunk of one triangle: its vertices of materials 0, 1 and 9 (wraps), half mixed with 1. */
function Chunk( key: string, level?: number, empty = false ): SdfChunk {
	return {
		Key: key,
		Coord: [ 0, 0, 0 ],
		...level === undefined ? {} : { Level: level },
		Version: 1,
		Mesh: {
			Positions: new Float32Array( [ 0, 0, 0, 1, 0, 0, 0, 0, 1 ] ),
			Normals: new Float32Array( [ 0, 1, 0, 0, 1, 0, 0, 1, 0 ] ),
			Ao: new Float32Array( [ 1, 0.5, 1 ] ),
			MaterialIds: new Uint16Array( [ 0, 1, 9 ] ),
			MaterialIdsB: new Uint16Array( [ 0, 1, 1 ] ),
			MaterialMix: new Uint8Array( [ 0, 0, 255 ] ),
			Indices: new Uint16Array( empty ? [] : [ 0, 1, 2 ] ),
		},
	};
}

describe( "the mesh tier on CSRender", () => {
	it.each( ["Mesh", "March"] as const )( "integrates Blender chunks, volume and dynamic edits (%s)", ( Tier ) => {
		const scene = new CsScene( { Basis: "blender" } );
		const receiver = new CsSdfRenderReceiver( scene, { Basis: "blender", Tier } );
		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		const legacy = Chunk( "legacy" );
		receiver.Handle( { Type: "chunks", Epoch: 1, Built: [legacy], Removed: [] } );
		const geometry = receiver.Layer.MeshOf( legacy.Key )!.geometry;
		expect( geometry.getAttribute( "position" ).getY( 2 ) ).toBe( -1 );
		expect( geometry.getAttribute( "normal" ).getZ( 0 ) ).toBe( 1 );
		const volume = {
			Data: new Uint8Array( 96 ).fill( 255 ), Resolution: [2, 3, 4] as const,
			Min: [2, 4, 6] as const, Spacing: 1, Range: 2,
		};
		receiver.Handle( { Type: "volume", Epoch: 1, Volume: ReorientVolume( volume, "blender" ) } );
		expect( receiver.Volume!.Basis ).toBe( "blender" );
		expect( receiver.Volume!.Min ).toEqual( [2, -10, 4] );
		const packed = Float32Array.of(
			3, -8, 5, 1, Math.SQRT1_2, 0, 0, Math.SQRT1_2,
			0.5, 0.5, 0.5, 0, 0, 0, 0, 0, 1, 1, 0, 0,
		);
		receiver.SetDynamic( packed, "blender" );
		scene.BeforeRender.forEach( before => before() );
		if ( Tier === "March" ) {
			expect( receiver.March!.Mesh.position.toArray() ).toEqual( [3, -8, 5.5] );
		} else {
			const sphere = receiver.Proxies!.Mesh.geometry.getAttribute( "proxySphere" );
			expect( [sphere.getX( 0 ), sphere.getY( 0 ), sphere.getZ( 0 )] ).toEqual( [3, -8, 5] );
		}
		receiver.Dispose();
	} );

	it( "draws Blender wire positions and normals in the existing scene basis", () => {
		const receiver = new CsSdfRenderReceiver( new CsScene() );
		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		const chunk = Chunk( "axes" );
		chunk.Mesh.Positions.set( [1, 2, 3, 4, 2, 3, 1, 5, 3] );
		chunk.Mesh.Normals.set( [0, 0, 1, 0, 0, 1, 0, 0, 1] );
		receiver.Handle( { Type: "chunks", Epoch: 1, Built: [{ ...chunk, Basis: "blender" }], Removed: [] } );
		const geometry = receiver.Layer.MeshOf( chunk.Key )!.geometry;
		expect( Array.from( geometry.getAttribute( "position" ).array ) ).toEqual( [1, 3, -2, 4, 3, -2, 1, 3, -5] );
		expect( geometry.getAttribute( "normal" ).getY( 0 ) ).toBe( 1 );
		expect( geometry.getAttribute( "normal" ).getZ( 0 ) ).toBeCloseTo( 0 );
		expect( Array.from( geometry.index!.array ) ).toEqual( [0, 1, 2] );
		expect( chunk.Mesh.Positions[1] ).toBe( 2 );
	} );

	it( "a mesh per chunk: coloured by material and occlusion, in the sun's shadows near", () => {
		const scene = new Scene();
		const layer = new CsSdfMeshLayer( scene, null );

		layer.Apply( { Built: [ Chunk( "a" ), Chunk( "far", 2 ), Chunk( "none", 0, true ) ], Removed: [], Remaining: 0 } );
		const mesh = layer.MeshOf( "a" )!;
		const color = mesh.geometry.getAttribute( "color" );
		const [ stone, clay ] = CsDefaultPalette;

		expect( [ layer.Count, layer.Triangles, layer.MeshOf( "none" ) ] ).toEqual( [ 2, 2, undefined ] );
		// sRGB, as the engine gives colours, into linear
		expect( color.getX( 0 ) ).toBeCloseTo( Linear( stone!.r ), 5 );
		expect( color.getX( 1 ) ).toBeCloseTo( Linear( clay!.r * 0.5 ), 5 );
		// material 9 wraps to 1, fully mixed into 1; a dark one, linear by a line
		expect( color.getY( 2 ) ).toBeCloseTo( Linear( clay!.g ), 5 );
		expect( Linear( 0.02 ) ).toBeCloseTo( 0.02 / 12.92 );
		expect( [ mesh.castShadow, mesh.receiveShadow, layer.MeshOf( "far" )!.castShadow ] ).toEqual( [ true, true, false ] );
		expect( scene.children ).toHaveLength( 2 );
		// Rebuilt: keep geometry and attributes; release them on removal.
		const disposed = vi.fn();
		const geometry = mesh.geometry;
		const freed = vi.fn();

		mesh.addEventListener( "dispose", disposed );
		geometry.addEventListener( "dispose", freed );
		layer.Apply( { Built: [ Chunk( "a", 2 ) ], Removed: [ "far", "missing" ], Remaining: 0 } );
		expect( [ layer.Count, layer.MeshOf( "a" ) === mesh, scene.children.length ] ).toEqual( [ 1, true, 1 ] );
		expect( [ mesh.geometry === geometry, mesh.castShadow ] ).toEqual( [ true, false ] );
		expect( [ freed.mock.calls.length, disposed.mock.calls.length ] ).toEqual( [ 0, 0 ] );
		// (no level: the finest, in the shadows again)
		layer.Apply( { Built: [ Chunk( "a" ) ], Removed: [], Remaining: 0 } );
		expect( mesh.castShadow ).toBe( true );
		// rebuilt empty, then gone: the mesh tells the renderer to free what it
		// keeps for it (its GPU memory leaked on every rebuild before)
		layer.Apply( { Built: [ Chunk( "a", 0, true ) ], Removed: [], Remaining: 0 } );
		expect( [ layer.Count, disposed.mock.calls.length ] ).toEqual( [ 0, 1 ] );
		expect( freed ).toHaveBeenCalledTimes( 1 );
		layer.Clear();
		expect( scene.children ).toEqual( [] );
	} );

	it( "rebinds equal-size arrays, reuses colors, and refreshes batch bounds on growth and shrink", () => {
		const scene = new Scene(),
			layer = new CsSdfMeshLayer( scene, null );
		layer.Apply( { Built: [ Chunk( "a" ) ], Removed: [], Remaining: 0 } );
		const geometry = layer.MeshOf( "a" )!.geometry;
		const position = geometry.getAttribute( "position" ),
			colors = geometry.getAttribute( "color" );
		const index = geometry.index,
			colorArray = colors.array;
		const moved = Chunk( "a" );
		moved.Mesh.Positions.fill( 12 );
		moved.Mesh.Ao.fill( 0 );
		layer.Apply( { Built: [ moved ], Removed: [], Remaining: 0 } );
		expect( geometry.getAttribute( "position" ) ).toBe( position );
		expect( position.array ).toBe( moved.Mesh.Positions );
		expect( geometry.getAttribute( "color" ).array ).toBe( colorArray );
		expect( Array.from( colorArray ) ).toEqual( Array( 9 ).fill( 0 ) );
		expect( geometry.index ).toBe( index );
		expect( index!.array ).toBe( moved.Mesh.Indices );
		expect( geometry.boundingBox!.min.x ).toBe( 12 );
		expect( geometry.boundingSphere!.center.x ).toBe( 12 );
		const large = Chunk( "a" );
		large.Mesh.Positions = new Float32Array( 12 ).fill( 20 );
		large.Mesh.Normals = new Float32Array( 12 );
		large.Mesh.Ao = new Float32Array( 4 );
		large.Mesh.MaterialIds = new Uint16Array( 4 );
		large.Mesh.MaterialIdsB = new Uint16Array( 4 );
		large.Mesh.MaterialMix = new Uint8Array( 4 );
		large.Mesh.Indices = new Uint16Array( [ 0, 1, 2, 1, 2, 3 ] );
		layer.Apply( { Built: [ large ], Removed: [], Remaining: 0 } );
		expect( layer.MeshOf( "a" )!.geometry ).toBe( geometry );
		expect( geometry.getAttribute( "position" ).count ).toBe( 4 );
		expect( geometry.getAttribute( "position" ) ).not.toBe( position );
		expect( geometry.index!.count ).toBe( 6 );
		layer.Apply( { Built: [ Chunk( "a" ) ], Removed: [], Remaining: 0 } );
		expect( geometry.getAttribute( "position" ).count ).toBe( 3 );
		expect( geometry.index!.count ).toBe( 3 );
		expect( geometry.boundingBox!.max.x ).toBe( 1 );
		const batch = scene.children[0] as BatchedMesh;
		const range = batch.getGeometryRangeAt( batch.getGeometryIdAt( 0 ) )!;
		expect( batch.geometry.getAttribute( "position" ).getX( range.vertexStart + 1 ) ).toBe( 1 );
		layer.Dispose();
	} );

	it( "takes chunks from a source, with a palette of its own", () => {
		const source = { Update: vi.fn( () => ( { Built: [ Chunk( "a" ) ], Removed: [], Remaining: 3 } ) ), Dispose: vi.fn() } as unknown as SdfChunkSource;
		const layer = new CsSdfMeshLayer( new Scene(), source, { Palette: [ { r: 1, g: 0, b: 0 } ], ShadowLevels: 0 } );

		expect( layer.Update().Remaining ).toBe( 3 );
		expect( layer.MeshOf( "a" )!.geometry.getAttribute( "color" ).getX( 1 ) ).toBeCloseTo( Linear( 0.5 ), 5 );
		expect( layer.MeshOf( "a" )!.castShadow ).toBe( false );
		expect( new CsSdfMeshLayer( new Scene(), null ).Update().Built ).toEqual( [] );
		layer.Dispose();
		expect( source.Dispose ).toHaveBeenCalled();
	} );

	it( "a far level is points, not another triangle mesh", () => {
		const scene = new Scene();
		const layer = new CsSdfMeshLayer( scene, null, { PointLevel: 2 } );

		layer.Apply( {
			Built: [ Chunk( "near" ), Chunk( "far", 2 ) ],
			Removed: [],
			Remaining: 0,
		} );
		expect( layer.MeshOf( "near" ) ).toBeDefined();
		expect( layer.MeshOf( "far" ) ).toBeUndefined();
		expect( layer.Points!.Count ).toBe( 3 );
		layer.Apply( { Built: [], Removed: [ "far" ], Remaining: 0 } );
		expect( layer.Points!.Count ).toBe( 0 );
		layer.Dispose();
	} );

	it( "bounds point footprints across camera motion, zoom and resolution without toggling in the transition band", () => {
		const layer = new CsSdfMeshLayer( new Scene(), null, { PointLevel: 2 } );
		const camera = new PerspectiveCamera( 90, 1, 0.1, 1000 );
		const chunk = Chunk( "far", 2 );

		camera.position.z = 10;
		layer.UpdateView( camera, 100 );
		layer.Apply( { Built: [ chunk, Chunk( "empty", 2, true ), Chunk( "near" ) ], Removed: [], Remaining: 0 } );
		expect( layer.MeshOf( "far" ) ).toBeDefined();
		const color = layer.MeshOf( "far" )!.geometry.getAttribute( "color" ).array.slice();

		layer.Hold();
		camera.position.z = 60;
		layer.UpdateView( camera, 100 );
		expect( layer.MeshOf( "far" ) ).toBeUndefined();
		expect( layer.Points!.Count ).toBe( 3 );
		expect( layer.Points!.Mesh.visible ).toBe( false );
		expect( layer.Points!.Mesh.geometry.getAttribute( "cseShade" ).array.slice( 0, 9 ) ).toEqual( color );
		// A rebuild may reuse the chunk object with a different footprint.
		chunk.Mesh.Positions = chunk.Mesh.Positions.map( ( value ) => value * 10 );
		layer.Apply( { Built: [ chunk ], Removed: [], Remaining: 0 } );
		expect( layer.MeshOf( "far" ) ).toBeDefined();
		chunk.Mesh.Positions = chunk.Mesh.Positions.map( ( value ) => value / 10 );
		layer.Apply( { Built: [ chunk ], Removed: [], Remaining: 0 } );
		expect( layer.MeshOf( "far" ) ).toBeUndefined();
		camera.position.z = 40;
		layer.UpdateView( camera, 100 );
		expect( layer.MeshOf( "far" ) ).toBeUndefined();
		layer.Reveal();
		camera.position.z = 30;
		layer.UpdateView( camera, 100 );
		expect( layer.Points!.Count ).toBe( 0 );
		expect( layer.MeshOf( "far" ) ).toBeDefined();
		const mesh = layer.MeshOf( "far" );

		camera.position.z = 40;
		layer.UpdateView( camera, 100 );
		expect( layer.MeshOf( "far" ) ).toBe( mesh );
		camera.position.z = 60;
		layer.UpdateView( camera, 100 );
		expect( layer.MeshOf( "far" ) ).toBeUndefined();
		layer.UpdateView( camera, 200 );
		expect( layer.MeshOf( "far" ) ).toBeDefined();
		layer.UpdateView( camera, 0 );
		expect( layer.Points!.Count ).toBe( 0 );
		camera.position.z = -5;
		layer.UpdateView( camera, 100 );
		expect( layer.MeshOf( "far" ) ).toBeDefined();
		const ortho = new OrthographicCamera( -50, 50, 50, -50, 0.1, 1000 );

		ortho.position.z = 60;
		layer.UpdateView( ortho, 100 );
		expect( layer.MeshOf( "far" ) ).toBeUndefined();
		ortho.zoom = 3;
		ortho.updateProjectionMatrix();
		layer.UpdateView( ortho, 100 );
		expect( layer.MeshOf( "far" ) ).toBeDefined();
		layer.PointLevel = Infinity;
		ortho.zoom = 0.1;
		ortho.updateProjectionMatrix();
		layer.UpdateView( ortho, 100 );
		expect( layer.MeshOf( "far" ) ).toBeDefined();
		layer.PointLevel = 2;
		layer.UpdateView( ortho, 100 );
		expect( layer.MeshOf( "far" ) ).toBeUndefined();
		layer.Apply( { Built: [], Removed: [ "far" ], Remaining: 0 } );
		layer.UpdateView( camera, 100 );
		expect( layer.MeshOf( "far" ) ).toBeUndefined();
		layer.Dispose();
	} );

	it( "keeps colours and loading visibility through point updates and level changes", () => {
		const scene = new Scene();
		const layer = new CsSdfMeshLayer( scene, null );
		const chunk = Chunk( "a", 2 );

		layer.Apply( { Built: [ chunk ], Removed: [], Remaining: 0 } );
		const color = layer.MeshOf( "a" )!.geometry.getAttribute( "color" ).array.slice();

		layer.Hold();
		layer.PointLevel = 2;
		expect( layer.MeshOf( "a" ) ).toBeUndefined();
		expect( layer.Points!.Mesh.visible ).toBe( false );
		expect( layer.Points!.Mesh.geometry.getAttribute( "cseShade" ).array.slice( 0, 9 ) ).toEqual( color );
		layer.Apply( { Built: [ chunk ], Removed: [], Remaining: 0 } );
		expect( layer.Points!.Mesh.visible ).toBe( false );
		layer.Reveal();
		expect( layer.Points!.Mesh.visible ).toBe( true );
		layer.PointLevel = Infinity;
		expect( layer.Points!.Count ).toBe( 0 );
		expect( layer.MeshOf( "a" ) ).toBeDefined();
		layer.Hold();
		layer.Reveal();
		layer.Apply( { Built: [ Chunk( "a", 2, true ) ], Removed: [], Remaining: 0 } );
		expect( layer.Count ).toBe( 0 );
		layer.Clear();
		layer.PointLevel = 0;
		expect( layer.Points!.Count ).toBe( 0 );
		layer.Dispose();
	} );

	it( "remounts a single chunk's batch when its rebuilt geometry outgrows its reservation", () => {
		const scene = new Scene();
		const layer = new CsSdfMeshLayer( scene, null );
		const chunk = Chunk( "growing" );

		layer.Apply( { Built: [ chunk ], Removed: [], Remaining: 0 } );
		const mesh = layer.MeshOf( chunk.Key )!;
		const batch = scene.children[0] as BatchedMesh;
		const large = Chunk( chunk.Key );

		large.Mesh.Positions = new Float32Array( 9000 * 3 );
		large.Mesh.Normals = new Float32Array( 9000 * 3 );
		large.Mesh.Ao = new Float32Array( 9000 );
		large.Mesh.MaterialIds = new Uint16Array( 9000 );
		large.Mesh.MaterialIdsB = new Uint16Array( 9000 );
		large.Mesh.MaterialMix = new Uint8Array( 9000 );
		large.Mesh.Indices = new Uint16Array( 18000 );
		layer.Apply( { Built: [ large ], Removed: [], Remaining: 0 } );
		expect( layer.MeshOf( chunk.Key ) ).toBe( mesh );
		expect( batch.instanceCount ).toBe( 1 );
		expect( scene.children ).toContain( batch );
		layer.Apply( { Built: Array.from( { length: 33 }, ( _, i ) => Chunk( `extra-${ i }` ) ), Removed: [], Remaining: 0 } );
		expect( batch.instanceCount ).toBe( 34 );
		layer.Dispose();
		expect( scene.children ).toEqual( [] );
	} );

	it( "reclaims departed chunks instead of growing buffers as a bounded world streams", () => {
		const scene = new Scene();
		const layer = new CsSdfMeshLayer( scene, null );
		const data = Chunk( "template" ).Mesh;

		data.Positions = new Float32Array( 1000 * 3 );
		data.Normals = new Float32Array( 1000 * 3 );
		data.Ao = new Float32Array( 1000 );
		data.MaterialIds = new Uint16Array( 1000 );
		data.MaterialIdsB = new Uint16Array( 1000 );
		data.MaterialMix = new Uint8Array( 1000 );
		data.Indices = new Uint16Array( 3000 );
		const anchored = { ...data, Positions: data.Positions.slice() };

		anchored.Positions[0] = 11;
		layer.Apply( { Built: [ { ...Chunk( "0" ), Mesh: data }, { ...Chunk( "anchor" ), Mesh: anchored } ], Removed: [], Remaining: 0 } );
		const batch = scene.children[0] as BatchedMesh;
		const vertices = batch.geometry.getAttribute( "position" ).count;
		const indices = batch.geometry.index!.count;

		for ( let i = 1; i <= 40; i++ ) {
			layer.Apply( { Built: [ { ...Chunk( `${ i }` ), Mesh: data } ], Removed: [ `${ i - 1 }` ], Remaining: 0 } );
			expect( [ layer.Count, batch.instanceCount ] ).toEqual( [ 2, 2 ] );
			expect( scene.children ).toEqual( [ batch ] );
			expect( batch.geometry.getAttribute( "position" ).count ).toBe( vertices );
			expect( batch.geometry.index!.count ).toBe( indices );
		}
		// The surviving chunk moved into the reclaimed prefix, with its
		// vertices and indices still addressing the same surface.
		expect( batch.geometry.getAttribute( "position" ).getX( 0 ) ).toBe( 11 );
		expect( batch.geometry.index!.getX( 0 ) ).toBe( 0 );
		layer.Dispose();
	} );
} );

describe( "SDF splats", () => {
	it( "builds both GPU shader languages and preserves loading state when the buffer grows", () => {
		const scene = new Scene();
		const cloud = new CsSdfPointCloud( scene );
		const camera = new CsScene().Camera;

		cloud.Set( Chunk( "a" ) );
		for ( const generate of [ GenerateGlsl, GenerateWgsl ] ) {
			const shaders = generate( cloud.Mesh, scene, camera );

			expect( shaders.Vertex ).toContain( "cseSplat" );
			expect( shaders.Vertex ).toContain( "cseShade" );
		}
		cloud.Show( false );
		const old = cloud.Mesh;
		const freed = vi.fn();

		old.geometry.addEventListener( "dispose", freed );
		cloud.SetBuffer( "large", new Float32Array( 900 ), new Float32Array() );
		expect( cloud.Mesh ).not.toBe( old );
		expect( freed ).toHaveBeenCalledOnce();
		expect( scene.children ).toEqual( [ cloud.Mesh ] );
		expect( cloud.Mesh.visible ).toBe( false );
		expect( cloud.Count ).toBe( 303 );
		expect( cloud.Mesh.geometry.getAttribute( "cseShade" ).getX( 3 ) ).toBe( 1 );
		cloud.Show( true );
		expect( cloud.Mesh.visible ).toBe( true );
		cloud.Remove( "missing" );
		cloud.Remove( "large" );
		cloud.Clear();
		expect( scene.children ).toEqual( [] );
		cloud.Show( true );
		expect( cloud.Mesh.visible ).toBe( false );
		cloud.Dispose();
	} );

	it( "keeps dense ownership through interleaved replacement, growth and removal", () => {
		const cloud = new CsSdfPointCloud( new Scene() );
		const expected = new Map<string, number[]>();
		let serial = 1;

		for ( let turn = 0; turn < 80; turn++ ) {
			const key = String( turn % 9 );

			if ( turn % 4 === 0 ) {
				cloud.Remove( key );
				expected.delete( key );
			} else {
				const values = Array.from( { length: turn % 13 * 7 }, () => serial++ );
				const positions = new Float32Array( values.flatMap( ( value ) => [ value, 2, 3 ] ) );

				expected.set( key, values );
				cloud.SetBuffer( key, positions, new Float32Array(), positions, 0.3 );
			}
			const splats = cloud.Mesh.geometry.getAttribute( "cseSplat" ) as InstancedBufferAttribute;
			const shades = cloud.Mesh.geometry.getAttribute( "cseShade" );
			const actual: number[] = [];

			for ( let i = 0; i < cloud.Count; i++ ) {
				actual.push( splats.getX( i ) );
				expect( splats.getY( i ) ).toBe( 2 );
				expect( splats.getZ( i ) ).toBe( 3 );
				expect( splats.getW( i ) ).toBeCloseTo( 0.3 );
				expect( shades.getX( i ) ).toBe( splats.getX( i ) );
			}
			expect( actual.sort( ( a, b ) => a - b ) ).toEqual(
				[ ...expected.values() ].flat().sort( ( a, b ) => a - b ),
			);
			expect( cloud.Mesh.geometry.instanceCount ).toBe( cloud.Count );
		}
		cloud.Clear();
		cloud.SetBuffer( "empty", new Float32Array(), new Float32Array() );
		cloud.Remove( "empty" );
		cloud.SetBuffer( "again", new Float32Array( [ 1, 2, 3 ] ), new Float32Array() );
		expect( cloud.Count ).toBe( 1 );
		cloud.Dispose();
	} );

	it( "uploads the appended range and merges pending edits until upload", () => {
		const cloud = new CsSdfPointCloud( new Scene() );

		cloud.SetBuffer( "a", new Float32Array( [ 1, 2, 3 ] ), new Float32Array() );
		const splats = cloud.Mesh.geometry.getAttribute( "cseSplat" ) as InstancedBufferAttribute;

		splats.clearUpdateRanges(); // the first draw consumed the upload
		cloud.SetBuffer( "b", new Float32Array( [ 4, 5, 6 ] ), new Float32Array() );
		expect( splats.updateRanges ).toEqual( [ { start: 4, count: 4 } ] );
		cloud.SetBuffer( "c", new Float32Array( [ 7, 8, 9 ] ), new Float32Array() );
		expect( splats.updateRanges ).toEqual( [ { start: 4, count: 8 } ] );
		cloud.Remove( "a" );
		expect( splats.updateRanges ).toEqual( [ { start: 0, count: 12 } ] );
		expect( splats.getX( 0 ) ).toBe( 7 );
		cloud.Dispose();
	} );

	it( "sizes splats from connected triangle edges, including coincident and empty data", () => {
		const cloud = new CsSdfPointCloud( new Scene() );
		const chunk = Chunk( "a" );

		chunk.Mesh.Positions = new Float32Array( [ 0, 0, 0, 100, 0, 0, 0, 1, 0 ] );
		cloud.Set( chunk );
		expect( cloud.Mesh.geometry.getAttribute( "cseSplat" ).getW( 0 ) ).toBeCloseTo( 1.3 );
		chunk.Mesh.Positions.fill( 0 );
		cloud.Set( chunk );
		expect( cloud.Mesh.geometry.getAttribute( "cseSplat" ).getW( 0 ) ).toBeCloseTo( 0.2 );
		cloud.Set( Chunk( "empty", 0, true ) );
		cloud.Dispose();
	} );
} );

describe( "the receiver on CSRender", () => {
	it( "retains warmed pipeline references until the world is replaced", async () => {
		const released: ReturnType<typeof vi.fn>[] = [];
		const receiver = new CsSdfRenderReceiver( new CsScene(), {
			Compile: async ( mesh ) => {
				const dispose = vi.fn();

				mesh.addEventListener( "dispose", dispose );
				released.push( dispose );
			},
		} );

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		await receiver.Warm();
		expect( released.length ).toBeGreaterThan( 0 );
		expect( released.every( ( dispose ) => dispose.mock.calls.length === 0 ) ).toBe( true );
		receiver.Handle( { Type: "begin", Epoch: 2, Settings: null } );
		expect( released.every( ( dispose ) => dispose.mock.calls.length === 1 ) ).toBe( true );
		receiver.Dispose();
		expect( released.every( ( dispose ) => dispose.mock.calls.length === 1 ) ).toBe( true );
	} );

	it( "waits for the queued first-area barrier as well as shaders", async () => {
		const pending: Array<() => void> = [];
		const receiver = new CsSdfRenderReceiver( new CsScene(), {
			Compile: () => new Promise<void>( ( resolve ) => pending.push( resolve ) ),
		} );
		const ready = vi.fn();

		const completed = receiver.Ready().then( ready );
		receiver.Handle( { Type: "begin", Epoch: 2, Settings: { Shadows: false } } );
		receiver.Handle( { Type: "meshed", Epoch: 1 } );
		await Promise.resolve();
		expect( ready ).not.toHaveBeenCalled();
		receiver.Handle( { Type: "chunks", Epoch: 2, Built: [ Chunk( "a" ) ], Removed: [] } );
		receiver.Handle( { Type: "meshed", Epoch: 2 } );
		await Promise.resolve();
		expect( ready ).not.toHaveBeenCalled();
		// All variants must finish, rather than just the last callback.
		pending.forEach( ( resolve ) => resolve() );
		await completed;
		await receiver.Ready();
		expect( ready ).toHaveBeenCalledOnce();
		receiver.Handle( { Type: "begin", Epoch: 3, Settings: null } );
		await receiver.Ready();
		receiver.Dispose();
	} );

	const Volume = ( first: number | undefined, slices: number, fill: number ) => ( {
		Data: new Uint8Array( 2 * 2 * slices * 4 ).fill( fill ),
		Resolution: [ 2, 2, 2 ] as [ number, number, number ],
		Min: [ 0, 0, 0 ] as [ number, number, number ],
		Spacing: 1,
		Range: 1,
		...first === undefined ? {} : { First: first },
	} );

	it( "a scene's chunks, its volume whole (slices into it), its dynamic edits; an older scene's ignored", () => {
		const csr = new CsScene();
		const scene = csr.Scene;
		const receiver = new CsSdfRenderReceiver( csr );

		// no SDF world yet: no dynamic edits
		expect( receiver.SetDynamic( new Float32Array( 1 ) ) ).toBe( false );
		expect( receiver.Handle( { Type: "begin", Epoch: 2, Settings: { Shadows: true } } ) ).toBe( true );
		// the scene asks for shadows: the sun casts them
		expect( csr.Lights.Shadows ).toBe( true );
		expect( receiver.Handle( { Type: "chunks", Epoch: 1, Built: [ Chunk( "old" ) ], Removed: [] } ) ).toBe( false );
		expect( receiver.Handle( { Type: "chunks", Epoch: 2, Built: [ Chunk( "a" ) ], Removed: [] } ) ).toBe( true );
		expect( receiver.Layer.Count ).toBe( 1 );
		// a slice of a volume not had: waits
		expect( receiver.Handle( { Type: "volume", Epoch: 2, Volume: Volume( 1, 1, 9 ) } ) ).toBe( false );
		expect( receiver.Handle( { Type: "volume", Epoch: 2, Volume: Volume( undefined, 2, 1 ) } ) ).toBe( true );
		expect( receiver.Handle( { Type: "volume", Epoch: 2, Volume: Volume( 1, 1, 7 ) } ) ).toBe( true );
		expect( [ receiver.Volume!.Data[0], receiver.Volume!.Data[16] ] ).toEqual( [ 1, 7 ] );
		// another resolution: a new whole volume
		expect( receiver.Handle( { Type: "volume", Epoch: 2, Volume: { ...Volume( 0, 4, 3 ), Resolution: [ 2, 2, 4 ] } } ) ).toBe( true );
		expect( receiver.Volume!.Resolution ).toEqual( [ 2, 2, 4 ] );
		// the volume into the shaders' textures
		expect( [ receiver.Nodes!.HasVolume, receiver.Nodes!.VolumeSize.value.z ] ).toEqual( [ true, 4 ] );
		expect( receiver.SetDynamic( new Float32Array( 20 ) ) ).toBe( true );
		expect( receiver.Nodes!.EditCount.value ).toBe( 1 );
		// before a frame: the lights into the march, the hulls, the cuts
		csr.BeforeRender.forEach( ( before ) => before() );
		expect( receiver.Proxies!.Count ).toBe( 0 );
		const packed = Float32Array.of(
			1, -3, 2, 1, 0.5, 0.5, 0.5, 0.5, 1, 2, 3, 0,
			0, 1, 0, 0, 1, 1, 0, 0,
		);
		expect( receiver.SetDynamic( packed, "blender" ) ).toBe( true );
		const pose = receiver.Nodes!.Dynamic.Data;
		expect( Array.from( pose.slice( 0, 4 ) ) ).toEqual( [1, 2, 3, 1] );
		expect( pose[4] ).toBeCloseTo( 0 );
		expect( pose[5] ).toBeCloseTo( Math.SQRT1_2 );
		expect( pose[6] ).toBeCloseTo( 0 );
		expect( pose[7] ).toBeCloseTo( Math.SQRT1_2 );
		expect( Array.from( pose.slice( 8, 12 ) ) ).toEqual( [1, 2, 3, 0] );
		// a scene without an SDF world drops it all
		receiver.Handle( { Type: "begin", Epoch: 3, Settings: null } );
		expect( csr.Lights.Shadows ).toBe( false );
		expect( [ receiver.Layer.Count, receiver.Volume, receiver.Nodes, receiver.Proxies, csr.BeforeRender.length ] ).toEqual( [ 0, null, null, null, 0 ] );
		expect( scene.children.filter( ( c ) => c instanceof Mesh ) ).toEqual( [] );
		receiver.Dispose();
		// shadows never, when the page says so; a map of a size asked
		const never = new CsScene();
		const sized = new CsScene();

		new CsSdfRenderReceiver( never, { Shadows: false } ).Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: true } } );
		new CsSdfRenderReceiver( sized, { ShadowMapSize: 512 } ).Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: true } } );
		expect( [ never.Lights.Shadows, sized.Lights.Sun.shadow.mapSize.x ] ).toEqual( [ false, 512 ] );
	} );

	it( "hides chunks until the colour and shadow shaders have compiled", async () => {
		const pending: Array<() => void> = [];
		const compile = vi.fn( () => new Promise<void>( ( resolve ) => {
			pending.push( resolve );
		} ) );
		const csr = new CsScene();
		const receiver = new CsSdfRenderReceiver( csr, { Compile: compile } );
		const before = receiver.Warm();

		receiver.Handle( {
			Type: "begin", Epoch: 1, Settings: { Shadows: true },
		} );
		receiver.Handle( {
			Type: "chunks", Epoch: 1, Built: [ Chunk( "a" ) ], Removed: [],
		} );
		expect( receiver.Layer.MeshOf( "a" )!.visible ).toBe( false );
		expect( compile ).toHaveBeenCalled();
		pending.forEach( ( resolve ) => resolve() );
		await before;
		await receiver.Warm();
		expect( receiver.Layer.MeshOf( "a" )!.visible ).toBe( true );
	} );

	it( "an old world's compile cannot reveal a newer world before its shaders are ready", async () => {
		const pending: Array<() => void> = [];
		const compile = vi.fn( () => new Promise<void>( ( resolve ) => pending.push( resolve ) ) );
		const receiver = new CsSdfRenderReceiver( new CsScene(), { Compile: compile } );

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		const oldWarm = receiver.Warm();
		const old = pending.splice( 0 );

		receiver.Handle( { Type: "begin", Epoch: 2, Settings: { Shadows: false, PointLevel: 0 } } );
		receiver.Handle( { Type: "chunks", Epoch: 2, Built: [ Chunk( "new", 3 ) ], Removed: [] } );
		old.forEach( ( resolve ) => resolve() );
		await oldWarm;
		expect( receiver.Layer.Points!.Mesh.visible ).toBe( false );
		pending.forEach( ( resolve ) => resolve() );
		await receiver.Warm();
		expect( receiver.Layer.Points!.Mesh.visible ).toBe( true );
		receiver.Dispose();
	} );

	it( "releases loading after a failed march-tier compile so rendering can retry", async () => {
		const compile = vi.fn( async () => {
			throw new Error( "temporary compiler failure" );
		} );
		const receiver = new CsSdfRenderReceiver( new CsScene(), { Compile: compile, Tier: "March", PointLevel: Infinity } );

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		await receiver.Warm();
		expect( compile ).toHaveBeenCalledTimes( 3 );
		receiver.Dispose();
	} );
} );
