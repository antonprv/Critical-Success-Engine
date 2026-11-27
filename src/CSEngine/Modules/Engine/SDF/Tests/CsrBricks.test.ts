/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import { CsScene, GenerateGlsl, GenerateWgsl } from "@cse/render";
import { CreateAabb, EditList, SdfField, ESdfShape, SdfVolume } from "../Source/Index";
import { CsSdfRaymarchLayer, CsSdfRenderReceiver, SdfLighting, SdfNodes } from "../Source/Csr/Index";

/** A 3D texture's slices marked to be sent alone. */
interface Layers {
	layerUpdates: Set<number>;
}

/** A ball in bricks of 0.1, the map's window round it; bounded by a box, or not. */
function Ball( bounded: boolean ): SdfVolume {
	const list = new EditList();
	const ball = list.Add( { Shape: ESdfShape.Sphere, Params: [ 1, 0, 0, 0 ] } );
	const volume = new SdfVolume( new SdfField( list ), {
		Spacing: 0.1,
		MapSize: 8,
		AtlasSize: [ 40, 40, 40 ],
		Budget: Infinity,
		Materials: true,
		...bounded ? { Bounds: CreateAabb( -2, -2, -2, 2, 2, 2 ) } : {},
	} );

	volume.CenterOn( 0, 0, 0, true );
	volume.Update();
	void ball;
	return volume;
}

describe( "the SDF world in bricks on CSRender", () => {
	it( "its atlases and map as 3D textures, its window and bounds as uniforms; uploaded again as they change", () => {
		const nodes = new SdfNodes();
		const volume = Ball( true );

		nodes.SetBricks( volume );
		expect( [ nodes.HasVolume, nodes.Bricks, nodes.BrickMapSize.value ] ).toEqual( [ true, volume, 8 ] );
		expect( nodes.AtlasSize.value.toArray() ).toEqual( [ 40, 40, 40 ] );
		expect( nodes.BoundsSize.value.toArray() ).toEqual( [ 4, 4, 4 ] );
		expect( nodes.VolumeSize.value.x ).toBeCloseTo( 40 );
		expect( nodes.BrickInfo.value.w ).toBeCloseTo( 0.8 );
		const map = nodes.BrickMap.version;

		// nothing changed: nothing uploaded
		nodes.UpdateBricks();
		expect( nodes.BrickMap.version ).toBe( map );
		// the distances sent once (the materials not yet)
		nodes.Distance.onUpdate!( nodes.Distance );
		const distance = nodes.Distance.version;
		const materials = nodes.Materials.version;

		// the map moved: uploaded
		volume.CenterOn( 3, 0, 0 );
		volume.Update();
		nodes.UpdateBricks();
		expect( nodes.BrickMap.version ).toBeGreaterThan( map );
		// a brick written into the second layer of slots: its slices of the
		// distances alone, the materials whole (never sent)
		volume.Atlas.Write( 16, new Uint8Array( 1000 ) );
		nodes.UpdateBricks();
		expect( nodes.Distance.version ).toBeGreaterThan( distance );
		expect( nodes.Materials.version ).toBeGreaterThan( materials );
		expect( [ ...( nodes.Distance as unknown as Layers ).layerUpdates ] ).toEqual( [ 10, 11, 12, 13, 14, 15, 16, 17, 18, 19 ] );
		expect( ( nodes.Materials as unknown as Layers ).layerUpdates.size ).toBe( 0 );
		nodes.Dispose();
	} );

	it( "unbounded: the map's window is the box; tier B built for both backends", () => {
		const scene = new CsScene();
		const nodes = new SdfNodes();

		nodes.SetBricks( Ball( false ) );
		expect( nodes.BoundsSize.value.x ).toBeCloseTo( 8 * 0.8 );
		const layer = new CsSdfRaymarchLayer( scene.Scene, nodes, new SdfLighting() );

		layer.Update();
		expect( GenerateGlsl( layer.Mesh, scene.Scene, scene.Camera ).Fragment ).toMatch( /cseSdfVolume/ );
		expect( GenerateWgsl( layer.Mesh, scene.Scene, scene.Camera ).Fragment ).toMatch( /cseSdfVolume/ );
		layer.Dispose();
		// without bricks: nothing to upload
		new SdfNodes().UpdateBricks();
	} );

	it( "the receiver takes bricks for the scene's world, and uploads them before every frame", () => {
		const scene = new CsScene();
		const receiver = new CsSdfRenderReceiver( scene, { Tier: "March" } );
		const volume = Ball( true );

		expect( receiver.SetBricks( volume ) ).toBe( false );
		receiver.Handle( { Type: "begin", Epoch: 1, Settings: { Shadows: false } } );
		expect( receiver.SetBricks( volume ) ).toBe( true );
		scene.BeforeRender.forEach( ( before ) => before() );
		expect( receiver.March!.Mesh.visible ).toBe( true );
		receiver.Dispose();
	} );
} );
