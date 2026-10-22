/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { InstancedMesh, PerspectiveCamera, Scene } from "three/webgpu";
import { CsScene, GenerateGlsl } from "@cse/render";
import { CreateAabb, DenseSdfGrid, EditList, GroundPlane, SdfField } from "../Source/Index";
import { CsSdfGrassLayer, CsSdfRenderReceiver, SdfNodes } from "../Source/Csr/Index";
import type { SdfVolumeData } from "../Source/Render/SdfVolumeTexture";

/** Flat ground at 0, 20 m across: grass enough for a few tiles. */
function Field(): SdfVolumeData {
	const grid = new DenseSdfGrid( new SdfField( new EditList(), new GroundPlane( 0 ) ), CreateAabb( -10, -1, -10, 10, 1, 10 ), 40 );

	const { Data, Resolution, Min, Spacing, Range } = grid as unknown as SdfVolumeData;

	// as the SDF worker sends it: plain data
	return { Data, Resolution, Min, Spacing, Range };
}

const Options = { Bounds: [ -10, -10, 10, 10 ] as [ number, number, number, number ], Density: 2, TrampleTexels: 32, LodDistance: 5 };

describe( "the SDF world's grass on CSRender", () => {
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
