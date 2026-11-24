import "fake-indexeddb/auto";
import { StorageSubsystem } from "@cse/storage";
import {
	ReadWorldPositionSave,
	WorldPositionStore,
	WriteWorldPositionSave,
} from "@cse/world-persistence";
import { expect, it, vi } from "vitest";
import { Encode } from "../../Modules/Common/DataStream/Source/MessagePack.ts";
import { IndexedDbBackend } from "../Source/Engine/Storage/SettingsStorage";

const door = { locationId: "town", instanceId: "east", localEntityId: "door" };

it( "isolates world snapshots from other namespaces and legacy entries", async () => {
	const backend = new IndexedDbBackend( "scoped-world-position", indexedDB, true );
	const storage = new StorageSubsystem( backend );
	const world = storage.Scope( "world" );
	const other = storage.Scope( "world:other" );
	const store = new WorldPositionStore( world, "town" );
	await backend.Write( "town", "legacy" );
	await other.Write( "town", null );
	await store.Save( [{ ...door, position: [1, 2, 3] }] );
	expect( Object.keys( await world.Load() ) ).toEqual( ["town"] );
	expect( ( await store.Load() )( door ) ).toEqual( [1, 2, 3] );
	await world.Remove( "town" );
	expect( ( await store.Load() )( door ) ).toBeUndefined();
	expect( await other.Read( "town" ) ).toBeNull();
	expect( await backend.Read( "town" ) ).toBe( "legacy" );
} );

it( "reads only the requested world snapshot from IndexedDB", async () => {
	const backend = new IndexedDbBackend( "world-position-test", indexedDB, true );
	const store = new WorldPositionStore( backend, "town" );
	const load = vi.spyOn( backend, "Load" );
	expect( ( await store.Load() )( door ) ).toBeUndefined();
	await store.Save( [{ ...door, position: [1, 2, 3] }] );
	expect( ( await store.Load() )( door ) ).toEqual( [1, 2, 3] );
	expect( load ).not.toHaveBeenCalled();
} );

it( "loads an existing snapshot through storage and rejects malformed bytes", async () => {
	let bytes = Array.from( WriteWorldPositionSave( [
		{ ...door, position: [1, 2, 3] },
	] ) );
	let stored = false;
	const store = new WorldPositionStore( {
		Load: async (): Promise<Record<string, number[]>> => (
			stored ? { slot: bytes } : {}
		),
		Write: async ( key, value ) => {
			expect( key ).toBe( "slot" );
			bytes = value as number[];
			stored = true;
		},
	}, "slot" );
	expect( ( await store.Load() )( door ) ).toBeUndefined();
	stored = true;
	const gate = { ...door, localEntityId: "gate" };
	expect( ( await store.Load( () => gate ) )( gate ) ).toEqual( [1, 2, 3] );
	await store.Save( [{ ...door, position: [4, 5, 6] }] );
	expect( ( await store.Load() )( door ) ).toEqual( [4, 5, 6] );
	bytes = [256];
	await expect( store.Load() ).rejects.toThrow( "Invalid stored world position save" );
} );

it( "migrates renamed addresses and drops removed entities", () => {
	const west = { ...door, instanceId: "west" };
	const renamed = { ...door, localEntityId: "gate" };
	const bytes = WriteWorldPositionSave( [
		{ ...door, position: [3, 4, 5] },
		{ ...west, position: [1, 2, 3] },
	] );
	const read = ReadWorldPositionSave(
		bytes,
		address => address.instanceId === "east" ? renamed : undefined,
	);

	expect( read( renamed ) ).toEqual( [3, 4, 5] );
	expect( read( door ) ).toBeUndefined();
	expect( read( west ) ).toBeUndefined();
	expect( () => ReadWorldPositionSave( bytes, () => renamed ) )
		.toThrow( "Duplicate migrated world position address" );
	expect(
		() => ReadWorldPositionSave(
			bytes,
			() => ( { ...door, instanceId: "" } ),
		),
	)
		.toThrow( "Invalid migrated world position address" );
} );

it( "round-trips a position independently of adjacent instances", () => {
	const bytes = WriteWorldPositionSave(
		[{ ...door, position: [3, -2, 0.5] }],
	);
	const read = ReadWorldPositionSave( bytes );

	expect( read( door ) ).toEqual( [3, -2, 0.5] );
	expect( Object.isFrozen( read( door ) ) ).toBe( true );
	expect( read( { ...door, instanceId: "west" } ) ).toBeUndefined();
} );

it(
	"rejects unknown versions, invalid positions and duplicate addresses",
	() => {
		const delta = { ...door, position: [1, 2, 3] as const };
		const row = ["town", "east", "door", [1, 2, 3]];

		expect(
			() => ReadWorldPositionSave(
				Encode( ["cse-world-positions", 2, []] ),
			),
		)
			.toThrow( "Unsupported world position save" );
		expect(
			() => ReadWorldPositionSave(
				Encode( ["cse-world-positions", 1, [row, row]] ),
			),
		)
			.toThrow( "Duplicate world position address" );
		expect( () => WriteWorldPositionSave( [delta, delta] ) )
			.toThrow( "Duplicate world position address" );
		expect(
			() => WriteWorldPositionSave(
				[{ ...door, position: [1, NaN, 3] }],
			),
		)
			.toThrow( "Invalid world position row" );
	},
);
