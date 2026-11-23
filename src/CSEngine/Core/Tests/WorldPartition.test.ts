import { CreateWorldCatalog } from "@cse/world-data";
import { WorldPartition } from "@cse/world-partition";
import { WorldRuntime } from "@cse/world-runtime";
import { expect, it } from "vitest";

const east = { locationId: "town", instanceId: "east" };
const west = { locationId: "town", instanceId: "west" };
const catalog = CreateWorldCatalog( {
	worlds: [],
	levels: [{
		version: 1, id: "town",
		instances: [east, west].map( ( { instanceId } ) => ( {
			id: instanceId, sceneId: "house",
			position: [0, 0, 0], rotation: [0, 0, 0, 1],
		} ) ),
	}],
	scenes: [{ id: "house", localEntityIds: [] }],
} );
const cells = [
	{ Id: "east", Instances: [east] }, { Id: "west", Instances: [west] },
];

it( "shares a cell budget across sources and serializes updates", async () => {
	const runtime = new WorldRuntime( catalog, ( { generation } ) => ( {
		value: generation, release() {},
	} ) );
	const partition = new WorldPartition( runtime, cells, 1 );
	await partition.Update( [
		{ Id: "east", Priority: 4 }, { Id: "west", Priority: 3 },
		{ Id: "east", Priority: 1 },
	] );
	const first = runtime.getActive( east );
	expect( first ).toBeDefined();
	expect( runtime.getActive( west ) ).toBeUndefined();
	await Promise.all( [
		partition.Update( [{ Id: "west", Priority: 3 }] ),
		partition.Update( [{ Id: "east", Priority: 4 }] ),
	] );
	expect( runtime.getActive( east ) ).toBeGreaterThan( first! );
	expect( runtime.getActive( west ) ).toBeUndefined();
} );

it( "retries failed retirement before reactivating a demanded cell", async () => {
	const runtime = new WorldRuntime( catalog, ( { generation } ) => ( {
		value: generation,
		release() {
			if ( fail ) {
				throw new Error( "release failed" );
			}
		},
	} ) );
	let fail = true;
	const partition = new WorldPartition( runtime, cells, 1 );
	const demand = [{ Id: "east", Priority: 1 }];
	await partition.Update( demand );
	await expect( partition.Update( [] ) ).rejects.toThrow( "release failed" );
	expect( runtime.getActive( east ) ).toBeUndefined();
	fail = false;
	await partition.Update( demand );
	expect( runtime.getActive( east ) ).toBe( 2 );
} );
