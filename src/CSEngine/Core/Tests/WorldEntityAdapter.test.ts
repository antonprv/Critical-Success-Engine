import { expect, it } from "vitest";
import { Component } from "../Source/Engine/Core/Component";
import { Comp, Ent, type SceneManifest } from "../Source/Engine/Core/EntityManifest";
import { BuildSceneIndex, CreateWorldCatalog } from "../../Modules/Engine/WorldData/Source/Index.ts";
import { CreateWorldEntityActivator } from "../../Modules/Engine/WorldRuntime/Source/EntityAdapter.ts";
import { WorldRuntime } from "../../Modules/Engine/WorldRuntime/Source/Index.ts";
import { MakeWorld } from "./helpers";

const East = { locationId: "town", instanceId: "east" };
const West = { locationId: "town", instanceId: "west" };

function Fixture( scene: SceneManifest ) {
	const { world } = MakeWorld();
	const catalog = CreateWorldCatalog( {
		worlds: [],
		levels: [{
			version: 1, id: "town",
			instances: [
				{ id: "east", sceneId: scene.id, position: [10, 0, 0], rotation: [0, 0, 1, 0] },
				{ id: "west", sceneId: scene.id, position: [-10, 0, 0], rotation: [0, 0, 0, 1] },
			],
		}],
		scenes: [BuildSceneIndex( scene )],
	} );
	const runtime = new WorldRuntime( catalog, CreateWorldEntityActivator(
		world, ( id ) => id === scene.id ? scene : undefined,
	) );
	return { runtime, world };
}

it( "places and retires only the entities in the selected instance", async () => {
	const door = Ent( "Door", [], { localEntityId: "door", position: [2, 0, 0] } );
	const { runtime, world } = Fixture( {
		id: "house", name: "House", description: "", entities: [door],
	} );
	const east = await runtime.load( East );
	const west = await runtime.load( West );
	expect( east.find( "door" )?.Transform.Position.ToTuple() ).toEqual( [8, 0, 0] );
	expect( east.find( "door" )?.Transform.Rotation.ToTuple() ).toEqual( [0, 0, 1, 0] );
	expect( west.find( "door" )?.Transform.Position.ToTuple() ).toEqual( [-8, 0, 0] );
	await runtime.unload( East );
	expect( east.find( "door" ) ).toBeUndefined();
	expect( world.Entities ).toEqual( [west.find( "door" )] );
	expect( door.position ).toEqual( [2, 0, 0] );
} );

it( "rolls back the failed entity and its earlier siblings", async () => {
	class Failing extends Component {
		public constructor() {
			super();
			throw new Error( "spawn failed" );
		}
	}
	const { runtime, world } = Fixture( {
		id: "house", name: "House", description: "",
		entities: [
			Ent( "Door", [], { localEntityId: "door" } ),
			Ent( "Window", [Comp( Failing )], { localEntityId: "window" } ),
		],
	} );
	const unrelated = world.Spawn( Ent( "Unrelated", [] ) );
	await expect( runtime.load( East ) ).rejects.toThrow( "spawn failed" );
	world.FlushLifecycle();
	expect( world.Entities ).toEqual( [unrelated] );
} );
