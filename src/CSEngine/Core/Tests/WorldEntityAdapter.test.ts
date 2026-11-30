import { expect, it } from "vitest";
import { Component } from "../Source/Engine/Core/Component";
import {
	Comp,
	Ent,
	type FSceneManifest,
} from "../Source/Engine/Core/EntityManifest";
import {
	BuildSceneIndex,
	CreateWorldCatalog,
} from "../../Modules/Engine/WorldData/Source/Index.ts";
import {
	CreateWorldEntityActivator,
	CreateWorldEntityPlacement,
	type WorldEntityPositionReader,
} from "../../Modules/Engine/WorldRuntime/Source/EntityAdapter.ts";
import {
	WorldRuntime,
	type WorldInstancePreparer,
} from "../../Modules/Engine/WorldRuntime/Source/Index.ts";
import { MakeWorld } from "./helpers";
import { CSTask, CSTaskCompletionSource } from "@cse/task";
import {
	CreateNativeWorldCollisionPreparer,
	CreateWorldCollisionPreparer,
} from "@cse/world-runtime/collision";
import { EPhysBodyType, EPhysShape } from "../Source/Workers/Common/CommonEnums";

const East = { locationId: "town", instanceId: "east" };
const West = { locationId: "town", instanceId: "west" };

it(
	"waits for the collision acknowledgement and removes only its own bodies",
	async () => {
		const { runtime: fixture } = Fixture(
			{ id: "house", name: "House", description: "", entities: [] },
		);
		const ready = new CSTaskCompletionSource();
		const bodies = new Set( [999] );
		const runtime = new WorldRuntime(
			fixture.catalog,
			() => ( { value: true, release() {
			} } ),
			CreateWorldCollisionPreparer( {
				Failed: false,
				SpawnLegacyBody: ( body ) => {
					expect( body.transform ).toEqual( [2, 3, 5, 0, 0, 0, 1] );
					expect( body.shape )
						.toEqual( { shape: EPhysShape.Box, size: [7, 11, 13] } );
					bodies.add( body.entityId );
				},
				RemoveBody: ( id ) => {
					bodies.delete( id );
				},
				Sync: () => bodies.has( 100 )
					? ready.Task
					: CSTask.CompletedTask,
			}, () => [{
				entityId: 100, bodyType: EPhysBodyType.Static,
				shape: { shape: EPhysShape.Box, size: [7, 11, 13] },
				transform: [2, 3, 5, 0, 0, 0, 1], layer: 1, mask: 1,
			}] ),
		);
		const loading = runtime.load( East );
		await Promise.resolve();
		expect( bodies.has( 100 ) ).toBe( true );
		expect( runtime.getActive( East ) ).toBeUndefined();
		ready.TrySetResult();
		await expect( loading ).resolves.toBe( true );
		await runtime.unload( East );
		expect( [ ...bodies ] ).toEqual( [999] );
	},
);

it(
	"prepares native static collision from a Blender catalog and releases it",
	async () => {
		const spawned: number[] = [];
		const removed: number[] = [];
		const catalog = CreateWorldCatalog( {
			coordinateVersion: 2, worlds: [],
			levels: [{ version: 1, id: "town", instances: [{
				id: "east", sceneId: "room", position: [2, 3, 5],
				rotation: [0, 0, 0, 1],
			}] }],
			scenes: [{ id: "room", localEntityIds: [] }],
		} );
		const prepare = CreateNativeWorldCollisionPreparer( {
			Failed: false,
			SpawnBody: body => {
				expect( body.transform ).toEqual( [2, -5, 3, 0, 0, 0, 1] );
				expect( body.shape ).toMatchObject( { size: [1, 2, 3] } );
				spawned.push( body.entityId );
			},
			RemoveBody: id => {
				removed.push( id );
			},
			Sync: () => CSTask.CompletedTask,
		}, ( { placement } ) => [{
			entityId: 7, bodyType: EPhysBodyType.Static, layer: 1, mask: 1,
			shape: { shape: EPhysShape.Box, size: [1, 2, 3] },
			transform: [...placement.position, ...placement.rotation],
		}] );
		const runtime = new WorldRuntime(
			catalog,
			() => ( { value: 1, release() {
			} } ),
			prepare,
		);

		await runtime.load( East );
		await runtime.unload( East );
		expect( spawned ).toEqual( [7] );
		expect( removed ).toEqual( [7] );
	},
);

function Fixture(
	scene: FSceneManifest,
	version: 1 | 2 = 1,
	readPosition?: WorldEntityPositionReader,
	prepare?: WorldInstancePreparer,
) {
	const { world } = MakeWorld();
	const catalog = CreateWorldCatalog( {
		worlds: [],
		levels: [{
			version, id: "town",
			instances: [
				{
					id: "east",
					sceneId: scene.id,
					position: [10, 0, 0],
					rotation: [0, 0, 1, 0],
				},
				{
					id: "west",
					sceneId: scene.id,
					position: [-10, 0, 0],
					rotation: [0, 0, 0, 1],
				},
			],
		}],
		scenes: [BuildSceneIndex( scene )],
	} );
	const runtime = new WorldRuntime( catalog, CreateWorldEntityActivator(
		world, ( id ) => id === scene.id ? scene : undefined, readPosition,
	), prepare );

	return { runtime, world };
}

it(
	"restores the addressed instance in scene-local Blender coordinates",
	async () => {
		const door = Ent(
			"Door",
			[],
			{ localEntityId: "door", position: [2, 0, 0] },
		);
		const readPosition: WorldEntityPositionReader = (
			{ locationId, instanceId, localEntityId },
		) => {
			expect( [locationId, localEntityId] ).toEqual( ["town", "door"] );

			return instanceId === "east" ? [3, 4, 5] : undefined;
		};
		const poses: number[][] = [];
		const prepare = CreateNativeWorldCollisionPreparer( {
			Failed: false,
			SpawnBody: body => {
				poses.push( body.transform.slice( 0, 3 ) );
			},
			RemoveBody() {
			},
			Sync: () => CSTask.CompletedTask,
		}, context => {
			const pose = CreateWorldEntityPlacement( context, readPosition )(
				"door",
				door.position,
			);

			return [{
				entityId: context.generation, bodyType: EPhysBodyType.Static,
				shape: { shape: EPhysShape.Box, size: [1, 1, 1] },
				transform: [...pose.position, ...pose.rotation], layer: 1,
				mask: 1,
			}];
		} );
		const { runtime, world } = Fixture( {
			id: "house", name: "House", description: "", coordinateVersion: 2,
			entities: [door],
		}, 2, readPosition, prepare );
		const west = await runtime.load( West );
		const east = await runtime.load( East );
		expect( east.find( "door" )?.Transform.Position.ToTuple() )
			.toEqual( [7, -4, 5] );
		expect( west.find( "door" )?.Transform.Position.ToTuple() )
			.toEqual( [-8, 0, 0] );
		await runtime.unload( East );
		const restored = await runtime.load( East );
		expect( restored.find( "door" )?.Transform.Position.ToTuple() )
			.toEqual( [7, -4, 5] );
		expect( world.Entities ).toHaveLength( 2 );
		expect( poses ).toEqual( [[-8, 0, 0], [7, -4, 5], [7, -4, 5]] );
		expect( door.position ).toEqual( [2, 0, 0] );
	},
);

it(
	"places and retires only the entities in the selected instance",
	async () => {
		const door = Ent(
			"Door",
			[],
			{ localEntityId: "door", position: [2, 0, 0] },
		);
		const { runtime, world } = Fixture( {
			id: "house", name: "House", description: "", entities: [door],
		} );
		const east = await runtime.load( East );
		const west = await runtime.load( West );
		expect( east.find( "door" )?.LegacyTransform.Position.ToTuple() )
			.toEqual( [8, 0, 0] );
		expect( east.find( "door" )?.LegacyTransform.Rotation.ToTuple() )
			.toEqual( [0, 0, 1, 0] );
		expect( west.find( "door" )?.LegacyTransform.Position.ToTuple() )
			.toEqual( [-8, 0, 0] );
		await runtime.unload( East );
		expect( east.find( "door" ) ).toBeUndefined();
		expect( world.Entities ).toEqual( [west.find( "door" )] );
		expect( door.position ).toEqual( [2, 0, 0] );
	},
);

it(
	"activates a Blender-basis placement with the expected height and heading",
	async () => {
		const door = Ent(
			"Door",
			[],
			{ localEntityId: "door", position: [2, 3, 4] },
		);
		const { runtime } = Fixture( {
			id: "house", name: "House", description: "", coordinateVersion: 2,
			entities: [door],
		}, 2 );
		const instance = await runtime.load( East );
		const transform = instance.find( "door" )!.LegacyTransform;
		// The authored half turn about Blender Z becomes a half turn about
		// runtime Y.
		expect( transform.Position.ToTuple() ).toEqual( [8, 4, 3] );
		expect( transform.Rotation.ToTuple() ).toEqual( [0, 1, 0, 0] );
		const native = instance.find( "door" )!.Transform;

		expect( native.Position.ToTuple() ).toEqual( [8, -3, 4] );
		expect( native.Rotation.ToTuple() ).toEqual( [0, 0, 1, 0] );
		await runtime.unload( East );
	},
);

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

it( "excludes non-spatial groups from instance placement", async () => {
	const scene: FSceneManifest = {
		id: "house", name: "House", description: "",
		entities: [
			Ent( "Group", [], { localEntityId: "group", hasTransform: false } ),
			Ent( "Door", [], { localEntityId: "door" } ),
		],
	};
	const reads: string[] = [];
	const { runtime, world } = Fixture( scene, 1, address => {
		reads.push( address.localEntityId );
		return undefined;
	} );
	const instance = await runtime.load( East );
	expect( instance.find( "group" )?.HasTransform ).toBe( false );
	expect( instance.find( "door" )?.HasTransform ).toBe( true );
	expect( reads ).toEqual( ["door"] );
	expect( world.Poses.Used ).toBe( 1 );
	await runtime.unload( East );
	expect( world.Count ).toBe( 0 );
} );
