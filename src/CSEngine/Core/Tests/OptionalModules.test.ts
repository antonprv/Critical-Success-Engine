/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import { FakePort } from "./Harness";

// The engine without one of its optional modules (ModuleRules.ts): each part
// of a module comes from virtual:cse/part/<Id>, null in a build without it.

afterEach( () => {
	vi.resetModules();
} );

describe( "the game logic without the Audio module", () => {
	it( "has no sounds: a script's sound says the module is missing", async () => {
		vi.doMock( "virtual:cse/part/AudioGameLogic", () => ( { Part: null } ) );
		const { GameLogicRuntime: Runtime } = await import( "../Source/Engine/Runtime/GameLogicRuntime" );
		const { SceneRegistry: Registry } = await import( "../Source/Engine/Scenes/SceneRegistry" );
		const runtime = new Runtime(
			Object.fromEntries( [ "render", "physics", "ui" ].map( ( key ) => [ key, new FakePort() ] ) ) as never,
			new Registry(),
		);

		expect( () => runtime.Context.Audio.PlaySound( "boom" ) )
			.toThrow( "PlaySound is part of the engine's Audio module" );
		vi.doUnmock( "virtual:cse/part/AudioGameLogic" );
	} );

	it( "with the module but no audio worker, the same", async () => {
		const { GameLogicRuntime: Runtime } = await import( "../Source/Engine/Runtime/GameLogicRuntime" );
		const { SceneRegistry: Registry } = await import( "../Source/Engine/Scenes/SceneRegistry" );
		const runtime = new Runtime(
			Object.fromEntries( [ "render", "physics", "ui" ].map( ( key ) => [ key, new FakePort() ] ) ) as never,
			new Registry(),
		);

		expect( () => runtime.Context.Audio.PlaySound( "boom" ) ).toThrow( "Audio module" );
	} );
} );

describe( "the game logic without the Sdf module", () => {
	it( "has no SDF world in a build without the Sdf module: the frame goes on, a script's edit says so", async () => {
		vi.resetModules();
		vi.doMock( "virtual:cse/part/SdfGameLogic", () => ( { Part: null } ) );
		const { GameLogicRuntime: Runtime } = await import( "../Source/Engine/Runtime/GameLogicRuntime" );
		const { SceneRegistry: Registry } = await import( "../Source/Engine/Scenes/SceneRegistry" );
		const runtime = new Runtime(
			Object.fromEntries( [ "render", "physics", "audio", "ui" ].map( ( key ) => [ key, new FakePort() ] ) ) as never,
			new Registry(),
		);
		const sdf = runtime.Context.Sdf;

		await sdf.WhenMeshed();
		sdf.Load( null );
		sdf.TickLoading();
		sdf.Tick( [ 0, 0, 0 ], [ 0, 0, 0, 1 ] );
		expect( [ sdf.Loaded, sdf.LoadError, sdf.TakeDynamic() ] ).toEqual( [ true, null, null ] );
		expect( () => sdf.Load( { Edits: [] } as never ) ).toThrow( "The scene's SDF world is part of the engine's Sdf module" );
		expect( () => sdf.Add( {} as never ) ).toThrow( "Add is part of the engine's Sdf module, which this project's build has not" );
		vi.doUnmock( "virtual:cse/part/SdfGameLogic" );
	} );
} );
