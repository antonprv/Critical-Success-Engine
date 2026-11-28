import { CreateWorldCatalog } from "@cse/world-data";
import { CSWorldPartition, WorldPartition } from "@cse/world-partition";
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
		value: generation,
		release() {
		},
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

it( "streams cells from moving sources within the shared budget", async () => {
	const runtime = new WorldRuntime( catalog, ( { generation } ) => ( {
		value: generation,
		release() {
		},
	} ) );
	const partition = new WorldPartition( runtime, [
		{ ...cells[0]!, Bounds: { Min: [1, 1, 0], Max: [2, 2, 1] } },
		{ ...cells[1]!, Bounds: { Min: [-2, -1, 0], Max: [-1, 0, 1] } },
	], 1 );
	await partition.UpdateFromSources( [
		{ Position: [0, 0, 0], Radius: 1, Priority: 5 },
	] );
	expect( runtime.getActive( east ) ).toBeUndefined();
	expect( runtime.getActive( west ) ).toBeDefined();
	await partition.UpdateFromSources( [
		{ Position: [-1, 0, 0], Radius: 0, Priority: 1 },
		{ Position: [1, 1, 0], Radius: 0, Priority: 2 },
	] );
	expect( runtime.getActive( west ) ).toBeUndefined();
	expect( runtime.getActive( east ) ).toBeDefined();
	await partition.UpdateFromSources( [] );
	expect( runtime.getActive( east ) ).toBeUndefined();
} );

it( "rejects malformed bounds and invalid source snapshots", async () => {
	const runtime = new WorldRuntime( catalog, () => ( {
		value: true,
		release() {
		},
	} ) );
	expect( () => new WorldPartition( runtime, [
		{ ...cells[0]!, Bounds: { Min: [2, 0, 0], Max: [1, 1, 1] } },
	], 1 ) ).toThrow( "Invalid bounds" );
	const partition = new WorldPartition( runtime, cells, 1 );
	await partition.Update( [{ Id: "east", Priority: 1 }] );
	await expect( partition.UpdateFromSources( [
		{ Position: [0, 0, 0], Radius: -1, Priority: 1 },
	] ) ).rejects.toThrow( "Invalid partition source" );
	expect( runtime.getActive( east ) ).toBe( true );
} );


it( "exports the existing constructor under its canonical name", () => {
	expect( CSWorldPartition ).toBe( WorldPartition );
	expect( CSWorldPartition.name ).toBe( "CSWorldPartition" );
} );
