/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, DataTexture, FloatType, Group, InstancedMesh, Matrix4, RGBAFormat, Mesh, MeshLambertNodeMaterial, PointLight, type Material } from "three/webgpu";
import { texture } from "three/tsl";
import { CsScene, GenerateGlsl, GenerateWgsl, type CsShading } from "../Source/Index";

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
	it( "forgets discarded caller materials without disposing them or retaining shading references", () => {
		const scene = new CsScene(),
			mark = Marking();
		const material = scene.Shaded( CsScene.Lit() ),
			dispose = vi.spyOn( material, "dispose" );

		scene.AddShading( mark.shading );
		scene.ForgetMaterial( material ); scene.ForgetMaterial( material );
		expect( mark.shaded.has( material ) ).toBe( false );
		expect( mark.shading.Remove ).toHaveBeenCalledOnce();
		expect( dispose ).not.toHaveBeenCalled();
		const other = Marking();

		scene.AddShading( other.shading );
		expect( other.shaded.has( material ) ).toBe( false );
		scene.Shaded( material );
		expect( other.shaded.has( material ) ).toBe( true );
	} );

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

describe( "the scene's meshes as spheres", () => {
	it( "each shown mesh, instances one by one, scaled; not the world's own, not hidden ones", () => {
		const scene = new CsScene();
		const spheres: number[][] = [];

		scene.Spawn( 1, { Kind: "Sphere", Diameter: 1 }, [ 1, 2, 3, 0, 0, 0, 1 ] );
		scene.Spawn( 2, { Kind: "Box", Size: [ 2, 2, 2 ] }, [ 0, 0, 0, 0, 0, 0, 1 ] );
		scene.SpawnInstances( 3, { Kind: "Sphere", Diameter: 2 }, [ [ 5, 0, 0, 0, 0, 0, 1 ], [ 6, 0, 0, 0, 0, 0, 1 ] ] );
		scene.SetVisible( 2, false );
		// the world's own (not a body), and one scaled to nothing
		const own = new Mesh( new BoxGeometry(), new MeshLambertNodeMaterial() );
		const flat = new Mesh( new BoxGeometry(), new MeshLambertNodeMaterial() );

		own.userData["cseBody"] = false;
		flat.scale.setScalar( 0 );
		// a pool moved: its instances through its matrix; one scaled to nothing
		const moved = new InstancedMesh( new BoxGeometry(), new MeshLambertNodeMaterial(), 1 );
		const empty = new InstancedMesh( new BoxGeometry(), new MeshLambertNodeMaterial(), 1 );

		moved.position.set( 0, 10, 0 );
		empty.setMatrixAt( 0, new Matrix4().makeScale( 0, 0, 0 ) );
		scene.Scene.add( own, flat, moved, empty );
		scene.Scene.updateMatrixWorld( true );
		scene.ForEachSphere( () => undefined );
		scene.ForEachSphere( ( ...sphere ) => spheres.push( sphere ) );
		expect( spheres.map( ( s ) => s.map( ( v ) => Math.round( v * 10 ) / 10 ) ) ).toEqual( [ [ 1, 2, 3, 0.5 ], [ 5, 0, 0, 1 ], [ 6, 0, 0, 1 ], [ 0, 10, 0, 0.5 ] ] );
	} );
} );

describe( "the shaders made without a GPU", () => {
	it( "a lit material's WGSL with a float texture: a renderer never started has none of the optional features", () => {
		const scene = new CsScene();
		const material = new MeshLambertNodeMaterial();

		// a float texture: whether the device filters it, three.js asks
		material.colorNode = texture( new DataTexture( new Float32Array( 4 ), 1, 1, RGBAFormat, FloatType ) );
		const mesh = new Mesh( new BoxGeometry(), material );

		scene.Scene.add( mesh );
		expect( GenerateWgsl( mesh, scene.Scene, scene.Camera ).Fragment ).toMatch( /textureSample|textureLoad/ );
	} );
} );

describe( "the shaders with the sun's shadow maps on", () => {
	it( "a mesh that receives them samples them; the same mesh without them, not", () => {
		const scene = new CsScene();
		const mesh = new Mesh( new BoxGeometry(), new MeshLambertNodeMaterial() );

		mesh.receiveShadow = true;
		scene.Scene.add( mesh );
		scene.Lights.SetShadows( { Cascades: 2 } );
		const lit = GenerateGlsl( mesh, scene.Scene, scene.Camera, { Shadows: true } ).Fragment;
		const plain = GenerateGlsl( mesh, scene.Scene, scene.Camera ).Fragment;

		expect( lit.length ).toBeGreaterThan( plain.length );
		expect( lit ).toMatch( /sampler2DShadow|texture\(.*depth|shadow/i );
	} );
} );
