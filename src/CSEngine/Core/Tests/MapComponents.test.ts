import { expect, it } from "vitest";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import { CMaterial } from "../Source/Engine/Components/Material";
import { ResolveMapMesh } from "../Source/Engine/Components/MapMeshSelection";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { IsMapModelPath } from "../Source/Engine/Projects/MapModelPath";
import { ERendMesh, ERendOpType } from "../Source/Workers/Common/CommonEnums";
import { MakeEngine } from "./engine";

it( "spawns the selected mesh and material on the same ECS entity", () => {
	const { world, ports } = MakeEngine();
	const entity = world.Spawn( Ent( "Map prop", [
		Comp( MeshRenderer, { Preset: "Sphere" } ),
		Comp( CMaterial, { Color: [0.3, 0.5, 0.7] } ),
	] ) );
	const mesh = entity.RequireComponent( MeshRenderer );

	world.FlushLifecycle();
	expect( mesh.Mesh ).toEqual( { shape: ERendMesh.Sphere, diameter: 1 } );
	expect( mesh.Color ).toEqual( [0.3, 0.5, 0.7] );
	expect( ports.render.sent[0] ).toMatchObject( {
		operation: ERendOpType.SpawnEntity, color: [0.3, 0.5, 0.7],
	} );

	entity.RequireComponent( CMaterial ).SetColor( [0.2, 0.4, 0.6] );
	expect( mesh.Color ).toEqual( [0.2, 0.4, 0.6] );
	expect( ports.render.sent.at( -1 ) ).toMatchObject( {
		color: [0.2, 0.4, 0.6],
	} );
} );

it( "resolves presets and project glTF paths for both map views", () => {
	expect( ResolveMapMesh( "Box", undefined )?.shape ).toBe( ERendMesh.Box );
	expect( ResolveMapMesh( "Capsule", "" )?.shape ).toBe( ERendMesh.Capsule );
	expect( ResolveMapMesh( "Cylinder", "" )?.shape ).toBe( ERendMesh.Cylinder );
	expect( ResolveMapMesh( "missing", "" ) ).toBeNull();
	expect( ResolveMapMesh( "Box", "Content/Models/Chair.GLTF" ) ).toEqual( {
		shape: ERendMesh.Gltf,
		rootUrl: "Content/Models/",
		sceneFilename: "Chair.GLTF",
	} );
	for ( const path of [
		"content/Chair.gltf", "Content/../Chair.gltf",
		"Content/./Chair.gltf", "Content//Chair.gltf",
		"Content/Chair%20.gltf", "Content/Chair.glb",
	] ) {
		expect( IsMapModelPath( path ), path ).toBe( false );
		expect( ResolveMapMesh( "Box", path ), path ).toBeNull();
	}
	expect( IsMapModelPath( null ) ).toBe( false );
} );

it(
	"keeps the default mesh color and accepts a material without a renderer",
	() => {
		const { world } = MakeEngine();
		const mesh = world.Spawn( Ent( "Prop", [
			Comp( MeshRenderer, { Preset: "Box" } ),
		] ) ).RequireComponent( MeshRenderer );
		const material = world.Spawn( Ent( "Tint", [Comp( CMaterial )] ) )
			.RequireComponent( CMaterial );

		world.FlushLifecycle();
		expect( mesh.Color ).toEqual( [0.75, 0.78, 0.82] );
		material.SetColor( [1, 0, 0] );
		expect( material.Color ).toEqual( [1, 0, 0] );
	},
);
