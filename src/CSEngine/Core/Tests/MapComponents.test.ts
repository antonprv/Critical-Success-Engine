import { expect, it } from "vitest";
import { CMesh } from "../Source/Engine/Components/Mesh";
import { CMaterial } from "../Source/Engine/Components/Material";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { RendMesh, RendOpType } from "../Source/Workers/Common/CommonEnums";
import { MakeEngine } from "./engine";

it( "spawns the selected mesh and material on the same ECS entity", () => {
	const { world, ports } = MakeEngine();
	const entity = world.Spawn( Ent( "Map prop", [
		Comp( CMesh, { Preset: "Sphere" } ),
		Comp( CMaterial, { Color: [0.3, 0.5, 0.7] } ),
	] ) );
	const mesh = entity.RequireComponent( CMesh );

	world.FlushLifecycle();
	expect( mesh.Mesh ).toEqual( { shape: RendMesh.Sphere, diameter: 1 } );
	expect( mesh.Color ).toEqual( [0.3, 0.5, 0.7] );
	expect( ports.render.sent[0] ).toMatchObject( {
		operation: RendOpType.SpawnEntity, color: [0.3, 0.5, 0.7],
	} );
} );
