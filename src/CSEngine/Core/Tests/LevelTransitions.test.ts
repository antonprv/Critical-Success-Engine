import {
	LevelTransitions, PrepareAnchoredPlayerSceneTransition,
	PreparePlayerSceneTransition,
} from "@cse/level-transitions";
import { expect, it, vi } from "vitest";
import { FVec3 } from "../Source/Engine/Math/Vec3";

const link = {
	Id: "next", From: { LocationId: "hall", AnchorId: "exit" },
	To: { LocationId: "yard", AnchorId: "entry" },
};

function Deferred<T>() {
	let release!: ( value: T ) => void;
	const promise = new Promise<T>( resolve => {
		release = resolve;
	} );

	return { promise, resolve: release };
}

it( "holds an arrival reservation until loading settles and releases on failure", async () => {
	const load = Deferred<boolean>();
	const clearance = Deferred<boolean>();
	const canArrive = vi.fn().mockReturnValueOnce( clearance.promise )
		.mockResolvedValue( true );
	const player = { Position: new FVec3(), Teleport: vi.fn() };
	const scenes = {
		CurrentSceneId: "hall", IsLoading: false,
		TryLoad: vi.fn().mockReturnValueOnce( load.promise )
			.mockImplementation(
				async ( id: string ) => {
					scenes.CurrentSceneId = id;
					return true;
				},
			),
	};
	const prepare = PrepareAnchoredPlayerSceneTransition( scenes, [
		{ id: "hall", version: 2, instances: [],
			anchors: [{ id: "exit", position: [0, 0, 0], radius: 1 }] },
		{ id: "yard", version: 2, instances: [],
			anchors: [{ id: "entry", position: [2, 0, 0], radius: 1 }] },
	], () => player, canArrive );
	const transitions = new LevelTransitions( [link] );
	const signal = new AbortController().signal;
	const first = transitions.Traverse( "first", "next", prepare, signal );

	await expect( transitions.Traverse( "second", "next", prepare, signal ) )
		.rejects.toThrow( "Arrival reserved" );
	expect( scenes.TryLoad ).not.toHaveBeenCalled();
	clearance.resolve( true );
	await vi.waitFor( () => expect( scenes.TryLoad ).toHaveBeenCalledOnce() );
	await expect( transitions.Traverse( "second", "next", prepare, signal ) )
		.rejects.toThrow( "Arrival reserved" );
	expect( scenes.TryLoad ).toHaveBeenCalledTimes( 1 );
	load.resolve( false );
	await expect( first ).rejects.toThrow( "Could not load" );
	await transitions.Traverse( "second", "next", prepare, signal );
	expect( player.Teleport ).toHaveBeenCalledExactlyOnceWith( new FVec3( 2, 0, 0 ) );
} );

it( "places the newly loaded player at the authored destination anchor", async () => {
	const source = { Position: new FVec3( 0, 0, 0 ), Teleport: vi.fn() };
	const destination = { Position: new FVec3(), Teleport: vi.fn() };
	const canArrive = vi.fn().mockReturnValueOnce( false )
		.mockReturnValue( true );
	const scenes = {
		CurrentSceneId: "hall", IsLoading: false,
		TryLoad: vi.fn( async ( id: string ) => {
			scenes.CurrentSceneId = id;
			return true;
		} ),
	};
	const prepare = PrepareAnchoredPlayerSceneTransition( scenes, [
		{ id: "hall", version: 2, instances: [],
			anchors: [{ id: "exit", position: [2, 0, 0], radius: 0.5 }] },
		{ id: "yard", version: 1, instances: [],
			anchors: [{ id: "entry", position: [3, 4, 5], radius: 1 }] },
	], () => scenes.CurrentSceneId === "hall" ? source : destination, canArrive );
	const transitions = new LevelTransitions( [link] );
	const signal = new AbortController().signal;

	await expect( transitions.Traverse( "player", "next", prepare, signal ) )
		.rejects.toThrow( "Departure rejected" );
	expect( scenes.TryLoad ).not.toHaveBeenCalled();
	expect( canArrive ).not.toHaveBeenCalled();
	source.Position.X = 2;
	await expect( transitions.Traverse( "player", "next", prepare, signal ) )
		.rejects.toThrow( "Arrival blocked" );
	expect( canArrive ).toHaveBeenCalledExactlyOnceWith(
		"player", link.To, [3, -5, 4], signal,
	);
	expect( scenes.TryLoad ).not.toHaveBeenCalled();
	await transitions.Traverse( "player", "next", prepare, signal );
	expect( source.Teleport ).not.toHaveBeenCalled();
	expect( destination.Teleport ).toHaveBeenCalledExactlyOnceWith( new FVec3( 3, -5, 4 ) );
} );

it( "rechecks departure at commit before capturing state or loading", async () => {
	const scenes = {
		CurrentSceneId: "hall", IsLoading: false,
		TryLoad: vi.fn().mockResolvedValue( true ),
	};
	const state = { Capture: vi.fn(), Restore: vi.fn() };
	const canDepart = vi.fn().mockReturnValue( true );
	const prepare = PreparePlayerSceneTransition(
		scenes, endpoint => endpoint.LocationId, state, canDepart,
	);
	const prepared = await prepare( "player", link, new AbortController().signal );

	canDepart.mockReturnValue( false );
	await expect( prepared.Commit() ).rejects.toThrow( "Departure rejected" );
	expect( canDepart ).toHaveBeenCalledExactlyOnceWith( "player", link.From );
	expect( state.Capture ).not.toHaveBeenCalled();
	expect( scenes.TryLoad ).not.toHaveBeenCalled();
} );

it( "captures player state before loading and restores it only on success", async () => {
	const steps: string[] = [];
	const scenes = {
		CurrentSceneId: "hall", IsLoading: false,
		TryLoad: vi.fn( async ( id: string ) => {
			steps.push( "load" );
			scenes.CurrentSceneId = id;
			return true;
		} ).mockResolvedValueOnce( false ),
	};
	const state = {
		Capture: vi.fn( () => {
			steps.push( "capture" );
			return { health: 73 };
		} ),
		Restore: vi.fn( () => steps.push( "restore" ) ),
	};
	const prepare = PreparePlayerSceneTransition( scenes, e => e.LocationId, state );
	const transitions = new LevelTransitions( [link] );
	const signal = new AbortController().signal;
	await expect( transitions.Traverse( "player", "next", prepare, signal ) )
		.rejects.toThrow( "Could not load" );
	expect( state.Restore ).not.toHaveBeenCalled();
	await transitions.Traverse( "player", "next", prepare, signal );
	expect( state.Capture ).toHaveBeenLastCalledWith( "player", link.From );
	expect( state.Restore ).toHaveBeenCalledExactlyOnceWith(
		"player", link.To, { health: 73 },
	);
	expect( steps ).toEqual( ["capture", "capture", "load", "restore"] );
} );

it( "checks the current scene and reports a failed destination load", async () => {
	const scenes = {
		CurrentSceneId: "hall", IsLoading: false,
		TryLoad: vi.fn().mockResolvedValueOnce( false )
			.mockResolvedValueOnce( true ),
	};
	const prepare = PreparePlayerSceneTransition( scenes, e => e.LocationId );
	const transition = new LevelTransitions( [link] );
	const signal = new AbortController().signal;
	await expect( transition.Traverse( "player", "next", prepare, signal ) )
		.rejects.toThrow( "Could not load destination scene \"yard\"" );
	await transition.Traverse( "player", "next", prepare, signal );
	expect( scenes.TryLoad ).toHaveBeenLastCalledWith( "yard" );
	scenes.CurrentSceneId = "yard";
	await expect( transition.Traverse( "player", "next", prepare, signal ) )
		.rejects.toThrow( "Source scene changed" );
	expect( scenes.TryLoad ).toHaveBeenCalledTimes( 2 );
} );

it( "prepares the destination before committing and rejects overlap", async () => {
	const transitions = new LevelTransitions( [link] );
	const prepared = { Commit: vi.fn(), Cancel: vi.fn() };
	const gate = Deferred<typeof prepared>();
	const prepare = vi.fn( () => gate.promise );
	const signal = new AbortController().signal;
	const traversal = transitions.Traverse( "actor", "next", prepare, signal );
	expect( prepare ).toHaveBeenCalledWith( "actor", link, signal );
	expect( prepared.Commit ).not.toHaveBeenCalled();
	await expect( transitions.Traverse( "actor", "next", prepare, signal ) )
		.rejects.toThrow( "pending transition" );
	gate.resolve( prepared );
	await traversal;
	expect( prepared.Commit ).toHaveBeenCalledTimes( 1 );
	expect( prepared.Cancel ).not.toHaveBeenCalled();
} );

it( "releases a late preparation when cancellation precedes commit", async () => {
	const transitions = new LevelTransitions( [link] );
	const prepared = { Commit: vi.fn(), Cancel: vi.fn() };
	const controller = new AbortController();
	const traversal = transitions.Traverse(
		"actor", "next", () => prepared, controller.signal,
	);
	controller.abort();
	await expect( traversal ).rejects.toHaveProperty( "name", "AbortError" );
	expect( prepared.Cancel ).toHaveBeenCalledTimes( 1 );
	expect( prepared.Commit ).not.toHaveBeenCalled();
	await transitions.Traverse(
		"actor", "next", () => prepared, new AbortController().signal,
	);
	expect( prepared.Commit ).toHaveBeenCalledTimes( 1 );
} );

it( "preserves the legacy level transition constructor", async () => {
	const api = await import( "@cse/level-transitions" );
	expect( api.LevelTransitions ).toBe( api.CSLevelTransitions );
} );
