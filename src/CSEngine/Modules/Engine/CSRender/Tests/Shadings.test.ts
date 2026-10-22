/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Group, Mesh, MeshLambertNodeMaterial, PointLight, type Material } from "three/webgpu";
import { CsScene, type CsShading } from "../Source/Index";

/** A shading that marks what it shades (and counts how often). */
function Marking() {
	const shaded = new Set<Material>();
	const shading: CsShading = {
		Apply: vi.fn( ( material: Material ) => shaded.add( material ) ),
		Remove: vi.fn( ( material: Material ) => shaded.delete( material ) ),
	};

	return { shaded, shading };
}

const Pose = [ 0, 0, 0, 0, 0, 0, 1 ] as const;

describe( "shadings of the scene's materials", () => {
	it( "every entity's material, there or to come, of every kind; once each; taken off again", () => {
		const scene = new CsScene();
		const { shaded, shading } = Marking();
		const model = new Group().add( new Mesh( new BoxGeometry(), [ new MeshLambertNodeMaterial(), new MeshLambertNodeMaterial() ] ) );

		scene.Spawn( 1, { Kind: "Box", Size: [ 1, 1, 1 ] }, Pose );
		scene.AddShading( shading );
		scene.SpawnInstances( 2, { Kind: "Box", Size: [ 1, 1, 1 ] }, [ Pose ] );
		scene.SpawnBatch( 3, [ { Shape: { Kind: "Box", Size: [ 1, 1, 1 ] }, Pose, Color: [ 1, 1, 1 ] } ] );
		scene.SpawnLod( 4, [ { Shape: { Kind: "Box", Size: [ 1, 1, 1 ] }, Distance: 0 } ], Pose );
		scene.SpawnModel( 5, { Root: model, Animations: [] }, Pose );
		// one material in two models: shaded once
		scene.SpawnModel( 6, { Root: model, Animations: [] }, Pose );
		// a pool's material, made by its owner
		const pool = scene.Shaded( CsScene.Lit() );

		expect( shaded.size ).toBe( 1 + 1 + 1 + 1 + 2 + 1 );
		expect( shaded.has( pool ) ).toBe( true );
		expect( shading.Apply ).toHaveBeenCalledTimes( shaded.size );
		// a second shading: on them all as well; a material shaded again: nothing new
		const second = Marking();

		scene.AddShading( second.shading );
		expect( second.shaded.size ).toBe( shaded.size );
		scene.Shaded( pool );
		expect( shading.Apply ).toHaveBeenCalledTimes( shaded.size );
		scene.RemoveShading( shading );
		scene.RemoveShading( shading );
		expect( [ shaded.size, second.shaded.size ] ).toEqual( [ 0, 7 ] );
		// something drawn that isn't an entity's: not shaded
		scene.Scene.add( new Mesh( new BoxGeometry(), new MeshLambertNodeMaterial() ) );
		const third = Marking();

		scene.AddShading( third.shading );
		expect( third.shaded.size ).toBe( 7 );
	} );

	it( "the point lights added, apart from the rest", () => {
		const scene = new CsScene();

		scene.Lights.Add( 1, { Kind: "Point", Position: [ 0, 0, 0 ] } );
		scene.Lights.Add( 2, { Kind: "Directional", Direction: [ 0, -1, 0 ] } );
		expect( scene.Lights.Points.map( ( light ) => light instanceof PointLight ) ).toEqual( [ true ] );
	} );
} );
