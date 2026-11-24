/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { InstancedMesh, PerspectiveCamera, Scene } from "three/webgpu";
import { CsScene, GenerateGlsl, GenerateWgsl } from "@cse/render";
import { CreateAabb, DenseSdfGrid, EditList, GroundPlane, SdfField } from "../Source/Index";
import { CsSdfGrassLayer, CsSdfRenderReceiver, SdfNodes } from "../Source/Csr/Index";
import type { SdfVolumeData } from "../Source/Engine/SdfVolumeData";
import { ReorientVolume } from "../Source/Engine/SdfVolumeData";

/** Flat ground at 0, 20 m across: grass enough for a few tiles. */
function Field(): SdfVolumeData {
	const grid = new DenseSdfGrid( new SdfField( new EditList(), new GroundPlane( 0 ) ), CreateAabb( -10, -1, -10, 10, 1, 10 ), 40 );

	const { Data, Resolution, Min, Spacing, Range } = grid as unknown as SdfVolumeData;

	// as the SDF worker sends it: plain data
	return { Data, Resolution, Min, Spacing, Range };
}

const Options = { Bounds: [ -10, -10, 10, 10 ] as [ number, number, number, number ], Density: 2, TrampleTexels: 32, LodDistance: 5 };

describe( "the SDF world's grass on CSRender", () => {
	it( "uses the same basis for asymmetric grass bounds and volume data", () => {
		const receiver = new CsSdfRenderReceiver( new CsScene(), { Basis: "blender" } );
		const bounds: [number, number, number, number] = [-4, -2, 5, 6];

		try {
			receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false, Grass: { ...Options, Bounds: bounds } } } );
			receiver.Handle( { Type: "volume", Epoch: 1, Volume: ReorientVolume( Field(), "blender" ) } );
			expect( receiver.Grass?.Field.Bounds ).toEqual( [-4, -6, 5, 2] );
			expect( receiver.Grass?.Count ).toBeGreaterThan( 0 );
			expect( bounds ).toEqual( [-4, -2, 5, 6] );
		} finally {
			receiver.Dispose();
		}
	} );

	it( "draws Blender roots with XY tiles, Z height and matching trampling", () => {
		const scene = new Scene();
		const grass = new CsSdfGrassLayer( scene, new SdfNodes( "blender" ), Options, [{ r: 0.2, g: 0.4, b: 0.1 }] );
		grass.Scatter( Field() );
		const oldTiles = grass.Tiles.slice();
		grass.Scatter( ReorientVolume( Field(), "blender" ) );
		expect( grass.Tiles.every( tile => !oldTiles.includes( tile ) ) ).toBe( true );
		expect( grass.Tiles.length ).toBeGreaterThan( 4 );
		const tile = grass.Tiles[0]!;
		const roots = tile.geometry.getAttribute( "grassRoot" );

		for ( let i = 0; i < roots.count; i++ ) {
			expect( Math.abs( roots.getZ( i ) ) ).toBeLessThan( 0.1 );
		}
		const camera = new PerspectiveCamera();
		camera.up.set( 0, 0, 1 );
		camera.position.set( 0, -5, 2 );
		grass.Update( 0.1, camera, visit => visit( 0, 0, 0.1, 1 ) );
		expect( grass.Field.FlatAt( 0, 0 ) ).toBeGreaterThan( 0 );
		expect( GenerateGlsl( tile, scene, camera ).Vertex ).toContain( "cseHorizontal" );
		expect( GenerateWgsl( tile, scene, camera ).Vertex ).toContain( "cseHorizontal" );
		grass.Dispose();
		expect( scene.children ).toEqual( [] );
	} );

	it( "keeps exact unchanged tiles, replaces changed ones and removes empty ones", () => {
		const scene = new Scene();
		const palette = [ { r: 0.2, g: 0.4, b: 0.1 } ];
		const grass = new CsSdfGrassLayer( scene, new SdfNodes(), Options, palette );
		const volume = Field();

		grass.Scatter( volume );
		const original = grass.Tiles.slice();
		const disposed = original.map( ( tile ) => vi.spyOn( tile, "dispose" ) );

		grass.Scatter( volume );
		expect( grass.Tiles ).toEqual( original );
		expect( disposed.every( ( spy ) => spy.mock.calls.length === 0 ) ).toBe( true );
		// A local patch changes root heights without changing blade counts.
		const nx = volume.Resolution[0];
		const ny = volume.Resolution[1];
		const changed = { ...volume, Data: volume.Data.slice() };

		for ( let z = 0; z < 8; z++ ) {
			for ( let y = 0; y < ny; y++ ) {
				for ( let x = 0; x < 8; x++ ) {
					const at = ( x + y * nx + z * nx * ny ) * 4;

					changed.Data[at] = Math.max( 0, volume.Data[at]! - 8 );
				}
			}
		}
		grass.Scatter( changed );
		expect( grass.Tiles.some( ( tile ) => original.includes( tile ) ) ).toBe( true );
		expect( disposed.some( ( spy ) => spy.mock.calls.length > 0 ) ).toBe( true );
		// A smaller empty patch removes some blades but retains the tile.
		const fewer = { ...changed, Data: changed.Data.slice() };

		for ( let z = 0; z < 4; z++ ) {
			for ( let y = 0; y < ny; y++ ) {
				for ( let x = 0; x < 4; x++ ) {
					fewer.Data[( x + y * nx + z * nx * ny ) * 4] = 255;
				}
			}
		}
		const count = grass.Count;

		grass.Scatter( fewer );
		expect( grass.Count ).toBeLessThan( count );
		const previous = grass.Tiles.slice();
		const colors = previous[0]!.geometry.getAttribute( "grassColor" ).array.slice();

		palette[0]!.r = 0.8;
		grass.Scatter( fewer );
		expect( grass.Tiles.every( ( tile ) => !previous.includes( tile ) ) ).toBe( true );
		expect( grass.Tiles[0]!.geometry.getAttribute( "grassColor" ).array ).not.toEqual( colors );
		grass.Field.RootColor[0] = 0.5;
		grass.Scatter( fewer );
		// Removing all ground also removes every retained tile.
		grass.Scatter( { ...volume, Data: new Uint8Array( volume.Data.length ).fill( 255 ) } );
		expect( grass.Tiles ).toEqual( [] );
		expect( scene.children ).toEqual( [] );
		grass.Dispose();
	} );

	it( "scatters once after every partition of a revision has been applied", () => {
		const receiver = new CsSdfRenderReceiver( new CsScene() );
		const volume = Field();

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false, Grass: Options } } );
		receiver.Handle( { Type: "volume", Epoch: 1, Volume: volume } );
		const grass = receiver.Grass!;
		const scatter = vi.spyOn( grass, "Scatter" );
		const slice = volume.Resolution[0] * volume.Resolution[1] * 4;
		const parts = [ 0, 10, 20, 30 ].map( ( first ) => ( {
			...volume, First: first, Data: volume.Data.slice( first * slice, ( first + 10 ) * slice ),
		} ) );

		expect( receiver.Handle( { Type: "volumes", Epoch: 1, Volumes: parts } ) ).toBe( true );
		expect( scatter ).toHaveBeenCalledTimes( 1 );
		expect( scatter.mock.calls[0]![0].Data ).toEqual( volume.Data );
		expect( receiver.Handle( { Type: "volumes", Epoch: 1, Volumes: [] } ) ).toBe( false );
		expect( receiver.Handle( { Type: "volumes", Epoch: 0, Volumes: parts } ) ).toBe( false );
		expect( scatter ).toHaveBeenCalledTimes( 1 );
		receiver.Handle( { Type: "begin", Epoch: 2, Settings: { Shadows: false, Grass: Options } } );
		// A partial update before the initial whole grid is still ignored.
		expect( receiver.Handle( { Type: "volumes", Epoch: 2, Volumes: parts } ) ).toBe( false );
		expect( receiver.Grass ).toBeNull();
		receiver.Dispose();
	} );
	it( "grows in tiles over the ground, each its own draw and bounds; thinned far away; pressed by spheres", () => {
		const scene = new Scene();
		const grass = new CsSdfGrassLayer( scene, new SdfNodes(), Options, [ { r: 0.2, g: 0.4, b: 0.1 } ] );
		const camera = new PerspectiveCamera();

		grass.Scatter( Field() );
		expect( grass.Count ).toBeGreaterThan( 500 );
		expect( grass.Tiles.length ).toBeGreaterThan( 4 );
		expect( scene.children.filter( ( c ) => c instanceof InstancedMesh ) ).toHaveLength( grass.Tiles.length );
		expect( grass.Tiles[0]!.boundingSphere!.radius ).toBeGreaterThan( 1 );
		camera.position.set( 0, 2, 0 );
		grass.Update( 0.1, camera, ( visit ) => visit( 0, 0, 0, 1 ) );
		const near = grass.Drawn;

		expect( near ).toBeLessThan( grass.Count );
		expect( grass.Field.FlatAt( 0, 0 ) ).toBeGreaterThan( 0 );
		// soon after: not uploaded again yet
		const version = grass.Texture.version;

		grass.Update( 0.001, camera, () => undefined );
		expect( grass.Texture.version ).toBe( version );
		camera.position.set( 0, 2, 200 );
		grass.Update( 0.1, camera, () => undefined );
		expect( grass.Drawn ).toBeLessThan( near );
		// grown again: the old tiles go
		grass.Scatter( Field() );
		expect( scene.children ).toHaveLength( grass.Tiles.length );
		grass.Dispose();
		expect( scene.children ).toEqual( [] );
	} );

	it( "its blades bent, cut by the edits, lit; the roots of their own colour where they merge with no layer", () => {
		const scene = new Scene();
		const grass = new CsSdfGrassLayer( scene, new SdfNodes(), { ...Options, Mask: 0 }, [ { r: 1, g: 0, b: 0 } ] );

		grass.Scatter( Field() );
		const shader = GenerateGlsl( grass.Tiles[0]!, scene, new PerspectiveCamera() );

		expect( shader.Vertex ).toMatch( /cseSdfShape/ );
		expect( shader.Vertex ).toMatch( /grassRoot/ );
		expect( shader.Fragment ).toMatch( /gl_FragColor|fragColor|out vec4/ );
		grass.Dispose();
	} );

	it( "the receiver grows it with a scene's volume, if the scene asks; meshes press it", () => {
		const csr = new CsScene();
		const receiver = new CsSdfRenderReceiver( csr );

		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false, Grass: Options } } );
		expect( receiver.Grass ).toBeNull();
		receiver.Handle( { Type: "volume", Epoch: 1, Volume: Field() } );
		expect( receiver.Grass!.Count ).toBeGreaterThan( 0 );
		csr.Spawn( 1, { Kind: "Sphere", Diameter: 1 }, [ 1, 0.5, 1, 0, 0, 0, 1 ] );
		csr.Scene.updateMatrixWorld( true );
		csr.BeforeRender.forEach( ( before ) => before() );
		expect( receiver.Grass!.Field.FlatAt( 1, 1 ) ).toBeGreaterThan( 0 );
		// another volume: grown again, the same layer
		const grass = receiver.Grass;

		receiver.Handle( { Type: "volume", Epoch: 1, Volume: Field() } );
		expect( receiver.Grass ).toBe( grass );
		// a scene without grass
		receiver.Handle( { Type: "begin", Epoch: 2, Settings: { Shadows: false } } );
		receiver.Handle( { Type: "volume", Epoch: 2, Volume: Field() } );
		expect( receiver.Grass ).toBeNull();
		// a scene without an SDF world: a volume of nobody's
		receiver.Handle( { Type: "begin", Epoch: 3, Settings: null } );
		expect( receiver.Handle( { Type: "volume", Epoch: 3, Volume: Field() } ) ).toBe( true );
		expect( receiver.Grass ).toBeNull();
		receiver.Dispose();
	} );
} );
