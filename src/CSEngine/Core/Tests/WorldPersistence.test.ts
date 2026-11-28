import "fake-indexeddb/auto";
import { SaveSubsystem } from "@cse/save";
import { StorageSubsystem } from "@cse/storage";
import {
	CSWorldPositionStore,
	ReadWorldPositionSave,
	WorldPositionStore,
	WriteWorldPositionSave,
} from "@cse/world-persistence";
import { expect, it, vi } from "vitest";
import { Encode } from "../../Modules/Common/DataStream/Source/MessagePack.ts";
import { CSIndexedDbBackend } from "../Source/Engine/Storage/SettingsStorage";
import SaveModule from "../../Modules/Engine/Save/Source/SaveModule.ts";

const door = { locationId: "town", instanceId: "east", localEntityId: "door" };

it( "prepares the configured exit checkpoint through the Save module", async () => {
	const backend = new CSIndexedDbBackend( "world-save-module-exit", indexedDB, true );
	const storage = new StorageSubsystem( backend );
	const save = new SaveSubsystem( storage );
	const module = new SaveModule();
	save.Register( "progress", () => 5 );
	try {
		module.StartAutosave( save, "disabled", 60_000, vi.fn(), false );
		await module.PrepareForExit();
		expect( await save.Load( "disabled" ) ).toBe( false );
		module.ShutdownModule();

		module.StartAutosave( save, "exit", 60_000, vi.fn() );
		await module.PrepareForExit();
		const restored = new SaveSubsystem( storage );
		expect( await restored.Load( "exit" ) ).toBe( true );
		expect( restored.Read( "progress" ) ).toBe( 5 );
	} finally {
		module.ShutdownModule();
	}
} );

it( "allows a failed final checkpoint to be retried without restarting autosave", async () => {
	const backend = new CSIndexedDbBackend( "world-exit-retry", indexedDB, true );
	const storage = new StorageSubsystem( backend );
	const save = new SaveSubsystem( storage );
	let progress = 6;
	save.Register( "progress", () => progress );
	await save.Save( "auto" );
	progress = 7;
	const write = vi.spyOn( backend, "Write" );
	write.mockRejectedValueOnce( new Error( "Storage unavailable" ) );
	const stop = save.StartAutosave( "auto", 60_000, vi.fn() );
	await expect( stop( true ) ).rejects.toThrow( "Storage unavailable" );
	expect( await save.Load( "auto" ) ).toBe( true );
	expect( save.Read( "progress" ) ).toBe( 6 );
	await expect( stop( true ) ).resolves.toBeUndefined();
	await expect( stop( true ) ).resolves.toBeUndefined();
	expect( write ).toHaveBeenCalledTimes( 2 );
	expect( await save.Load( "auto" ) ).toBe( true );
	expect( save.Read( "progress" ) ).toBe( 7 );
} );

it( "commits one final autosave after an in-flight write", async () => {
	vi.useFakeTimers();
	try {
		let finishWrite!: () => void;
		const backend = new CSIndexedDbBackend( "world-exit-save", indexedDB, true );
		const write = vi.spyOn( backend, "Write" ).mockImplementationOnce(
			() => new Promise<void>( resolve => {
				finishWrite = resolve;
			} ),
		);
		const storage = new StorageSubsystem( backend );
		const save = new SaveSubsystem( storage );
		let progress = 1;
		save.Register( "progress", () => progress );
		const stop = save.StartAutosave( "auto", 100, vi.fn() );
		await vi.advanceTimersByTimeAsync( 100 );
		progress = 2;
		const exit = stop( true );
		expect( stop( true ) ).toBe( exit );
		await vi.advanceTimersByTimeAsync( 500 );
		expect( write ).toHaveBeenCalledTimes( 1 );
		vi.useRealTimers();
		finishWrite();
		await exit;
		expect( write ).toHaveBeenCalledTimes( 2 );
		const restored = new SaveSubsystem( storage );
		expect( await restored.Load( "auto" ) ).toBe( true );
		expect( restored.Read( "progress" ) ).toBe( 2 );
	} finally {
		vi.useRealTimers();
	}
} );

it( "retries autosave after failure, waits for writes and stops scheduling", async () => {
	vi.useFakeTimers();
	try {
		let finishWrite!: () => void;
		const write = vi.fn( () => new Promise<void>( resolve => {
			finishWrite = resolve;
		} ) );
		const save = new SaveSubsystem( new StorageSubsystem( {
			Name: "test", Load: async () => ( {} ), Write: write,
			Remove: async () => {
			},
		} ) );
		const capture = vi.fn( () => 1 ).mockImplementationOnce( () => {
			throw new Error( "Capture failed" );
		} );
		const onError = vi.fn();
		save.Register( "progress", capture );
		const stop = save.StartAutosave( "auto", 100, onError );
		await vi.advanceTimersByTimeAsync( 100 );
		expect( onError ).toHaveBeenCalledWith( new Error( "Capture failed" ) );
		expect( write ).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync( 500 );
		expect( capture ).toHaveBeenCalledTimes( 2 );
		expect( write ).toHaveBeenCalledTimes( 1 );
		stop();
		finishWrite();
		await vi.advanceTimersByTimeAsync( 500 );
		expect( capture ).toHaveBeenCalledTimes( 2 );
	} finally {
		vi.useRealTimers();
	}
} );

it( "migrates a legacy piece and preserves loaded state on incompatible versions", async () => {
	const storage = new StorageSubsystem(
		new CSIndexedDbBackend( "world-save-migration", indexedDB, true ),
	);
	const records = storage.Scope( "game-saves" );
	await records.Write( "old", [2, "Old", 1, [["progress", 3], ["other", false]]] );
	await records.Write( "future", [3, "Future", 2, [["progress", 4, 3]]] );
	const save = new SaveSubsystem( storage );
	const migrate = vi.fn( ( value ) => ( { level: value } ) );
	save.Register( "progress", () => ( { level: 4 } ), { version: 2, migrate } );
	await expect( save.Load( "old" ) ).resolves.toBe( true );
	expect( migrate ).toHaveBeenCalledWith( 3, 1 );
	expect( save.Read( "progress" ) ).toEqual( { level: 3 } );
	expect( save.Read( "other" ) ).toBe( false );
	await expect( save.Load( "future" ) ).rejects.toThrow( "Unsupported version 3" );
	expect( save.Read( "progress" ) ).toEqual( { level: 3 } );
	await save.Save( "current" );
	await save.Load( "current" );
	expect( save.Read( "progress" ) ).toEqual( { level: 4 } );
	expect( migrate ).toHaveBeenCalledTimes( 1 );
} );

it( "lists old and new saves, resumes the latest and deletes it", async () => {
	const storage = new StorageSubsystem(
		new CSIndexedDbBackend( "world-save-catalog", indexedDB, true ),
	);
	const save = new SaveSubsystem( storage );
	expect( await save.LoadLatest() ).toBe( false );
	await storage.Scope( "game-saves" ).Write( "old", [1, [["progress", 1]]] );
	save.Register( "progress", () => 2 );
	const preview = "data:image/png;base64,AAAA";
	await save.Save( "new", "Город", async () => preview );
	await expect( save.Save( "new", "Broken", () => {
		throw new Error( "Frame capture failed" );
	} ) ).rejects.toThrow( "Frame capture failed" );
	const record = await storage.Scope( "game-saves" ).Read( "new" );
	expect( await save.List() ).toEqual( [
		{
			id: "new", name: "Город", savedAt: expect.any( Number ), preview,
			sizeBytes: new TextEncoder().encode( JSON.stringify( record ) ).length,
		},
		{
			id: "old", name: "old", savedAt: null, preview: null,
			sizeBytes: "[1,[[\"progress\",1]]]".length,
		},
	] );
	expect( await save.LoadLatest() ).toBe( true );
	expect( save.Read( "progress" ) ).toBe( 2 );
	await save.Delete( "new" );
	expect( await save.Load( "new" ) ).toBe( false );
	expect( save.Read( "progress" ) ).toBe( 2 );
	expect( await save.LoadLatest() ).toBe( true );
	expect( save.Read( "progress" ) ).toBe( 1 );
} );

it( "restores a world piece and keeps a committed save after capture fails", async () => {
	const open = () => new SaveSubsystem( new StorageSubsystem(
		new CSIndexedDbBackend( "world-save-record", indexedDB, true ),
	) );
	const save = open();
	save.Register( "positions", async () => Array.from( WriteWorldPositionSave(
		[{ ...door, position: [1, 2, 3] }],
	) ) );
	save.Register( "player", () => ( { level: 2 } ) );
	await save.Save( "first" );
	save.Register( "broken", () => {
		throw new Error( "capture failed" );
	} );
	await expect( save.Save( "first" ) ).rejects.toThrow( "capture failed" );

	const restored = open();
	expect( restored.Read( "positions" ) ).toBeUndefined();
	expect( await restored.Load( "first" ) ).toBe( true );
	const positions = restored.Read( "positions" ) as number[];
	expect( ReadWorldPositionSave( Uint8Array.from( positions ) )( door ) )
		.toEqual( [1, 2, 3] );
	expect( restored.Read( "player" ) ).toEqual( { level: 2 } );
	expect( await restored.Load( "missing" ) ).toBe( false );
	expect( restored.Read( "positions" ) ).toEqual( positions );
} );

it( "isolates world snapshots from other namespaces and legacy entries", async () => {
	const backend = new CSIndexedDbBackend( "scoped-world-position", indexedDB, true );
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
	const backend = new CSIndexedDbBackend( "world-position-test", indexedDB, true );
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


it( "exports the existing constructor under its canonical name", () => {
	expect( CSWorldPositionStore ).toBe( WorldPositionStore );
	expect( CSWorldPositionStore.name ).toBe( "CSWorldPositionStore" );
} );

it( "preserves the legacy save constructor", async () => {
	const api = await import( "@cse/save" );
	expect( api.SaveSubsystem ).toBe( api.CSSaveSubsystem );
} );

it( "preserves the legacy storage constructor", async () => {
	const api = await import( "@cse/storage" );
	expect( api.StorageSubsystem ).toBe( api.CSStorageSubsystem );
} );
