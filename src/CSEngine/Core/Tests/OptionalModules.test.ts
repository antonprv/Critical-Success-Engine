/* eslint-disable @cse/max-len */
// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakePort } from "./Harness";
import { EGameLogicMsg } from "../Source/Workers/Common/CommonEnums";

// The engine without one of its optional modules (ModuleRules.ts): each part
// of a module comes from virtual:cse/part/<Id>, null in a build without it.

beforeEach( () => {
	vi.resetModules();
} );

describe( "the game logic without the Physics module", () => {
	it( "boots a scene without a simulation: ready at once, no worker to wait for; a body says the module is missing", async () => {
		vi.doMock( "virtual:cse/part/PhysicsGameLogic", () => ( { Part: null } ) );
		const { Harness } = await import( "./Harness" );
		const { SceneRegistry } = await import( "../Source/Engine/Scenes/SceneRegistry" );
		const harness = new Harness(
			new SceneRegistry().Register( { id: "empty", name: "Empty", description: "", entities: [] } ),
		);

		await harness.BootToScene();
		const physics = harness.runtime.Context.Physics;

		expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBe( "empty" );
		expect( [ physics.Ready, physics.Failed, physics.GetKind( 1 ) ] ).toEqual( [ true, false, undefined ] );
		physics.HandleMessage( {} as never );
		await physics.Sync();
		const gravity = physics.Gravity.Clone();
		const pending = harness.physics.sent.length;
		await physics.ResetWorld( { gravity: [ 1, 2, 3 ] } );
		await physics.ResetLegacyWorld( { gravity: [ 3, 2, 1 ] } );
		expect( physics.Gravity ).toEqual( gravity );
		expect( harness.physics.sent.length ).toBe( pending );
		harness.runtime.SetFixedDelta( 1 / 30 );
		expect( physics.FixedDelta ).toBe( 1 / 30 );
		expect( () => physics.RemoveBody( 1 ) ).toThrow( "RemoveBody is part of the engine's Physics module" );
		vi.doUnmock( "virtual:cse/part/PhysicsGameLogic" );
	} );

	it( "binds nothing to the module's contract: resolving it names the module", async () => {
		vi.doMock( "virtual:cse/part/PhysicsGameLogic", () => ( { Part: null } ) );
		const { Harness } = await import( "./Harness" );
		const { SceneRegistry } = await import( "../Source/Engine/Scenes/SceneRegistry" );
		const { IPhysicsSubsystem } = await import( "../Source/Modules/Physics/Contracts" );
		const { IAudioSubsystem } = await import( "../Source/Modules/Audio/Contracts" );
		const harness = new Harness( new SceneRegistry().Register( { id: "empty", name: "Empty", description: "", entities: [] } ) );

		await harness.BootToScene();
		const container = harness.runtime.Context.Container!;

		expect( () => container.Resolve( IPhysicsSubsystem ) ).toThrow(
			"Nothing is bound to IPhysicsSubsystem: IPhysicsSubsystem is part of the engine's Physics module, which this project's build has not",
		);
		// a module the build has: bound by its installer
		expect( container.Resolve( IAudioSubsystem ) ).toBe( harness.runtime.Context.Audio );
		vi.doUnmock( "virtual:cse/part/PhysicsGameLogic" );
	} );

	it( "with the module but no physics worker, the same", async () => {
		const { CSGameLogicRuntime: Runtime } = await import( "../Source/Engine/Runtime/GameLogicRuntime" );
		const { SceneRegistry: Registry } = await import( "../Source/Engine/Scenes/SceneRegistry" );
		const runtime = new Runtime(
			Object.fromEntries( [ "render", "ui" ].map( ( key ) => [ key, new FakePort() ] ) ) as never,
			new Registry(),
		);

		expect( runtime.Context.Physics.Ready ).toBe( true );
		const ready: number[] = [];

		runtime.OnFramePauseReady = ( token ) => {
			ready.push( token );
		};
		runtime.HandleMainMessage( { type: EGameLogicMsg.AwaitPhysicsPause, token: 5 } );
		expect( ready ).toEqual( [5] );
	} );
} );

describe( "the game logic without the Audio module", () => {
	it( "has no sounds: a script's sound says the module is missing", async () => {
		vi.doMock( "virtual:cse/part/AudioGameLogic", () => ( { Part: null } ) );
		const { CSGameLogicRuntime: Runtime } = await import( "../Source/Engine/Runtime/GameLogicRuntime" );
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
		const { CSGameLogicRuntime: Runtime } = await import( "../Source/Engine/Runtime/GameLogicRuntime" );
		const { SceneRegistry: Registry } = await import( "../Source/Engine/Scenes/SceneRegistry" );
		const runtime = new Runtime(
			Object.fromEntries( [ "render", "physics", "ui" ].map( ( key ) => [ key, new FakePort() ] ) ) as never,
			new Registry(),
		);

		expect( () => runtime.Context.Audio.PlaySound( "boom" ) ).toThrow( "Audio module" );
	} );
} );

describe( "the game logic without the CSharpScripting module", () => {
	it( "runs no C# components even given a loader: the log and a toast say which module is missing", async () => {
		vi.doMock( "virtual:cse/part/CSharpGameLogic", () => ( { Part: null } ) );
		const { Harness } = await import( "./Harness" );
		const { SceneRegistry } = await import( "../Source/Engine/Scenes/SceneRegistry" );
		const { Logger } = await import( "../Source/Logging/Logger" );
		const { EUiMsg } = await import( "../Source/Workers/Common/CommonEnums" );
		const exceptions = vi.spyOn( Logger, "LogException" ).mockImplementation( () => undefined );
		const load = vi.fn();
		const harness = new Harness(
			new SceneRegistry().Register( { id: "empty", name: "Empty", description: "", entities: [] } ),
			undefined, undefined, undefined, undefined,
			load,
		);

		await harness.BootToScene();
		expect( load ).not.toHaveBeenCalled();
		expect( harness.runtime.Context.Scripts ).toBeNull();
		expect( ( exceptions.mock.calls[0]![0] as Error ).message )
			.toMatch( /^Running C# components is part of the engine's CSharpScripting module/ );
		expect( harness.UiMessages( EUiMsg.Toast ).some( ( t ) => String( t["message"] ).includes( "C# scripts failed to load" ) ) )
			.toBe( true );
		vi.doUnmock( "virtual:cse/part/CSharpGameLogic" );
	} );
} );

describe( "the game logic without the Sdf module", () => {
	it( "has no SDF world in a build without the Sdf module: the frame goes on, a script's edit says so", async () => {
		vi.resetModules();
		vi.doMock( "virtual:cse/part/SdfGameLogic", () => ( { Part: null } ) );
		const { CSGameLogicRuntime: Runtime } = await import( "../Source/Engine/Runtime/GameLogicRuntime" );
		const { SceneRegistry: Registry } = await import( "../Source/Engine/Scenes/SceneRegistry" );
		const runtime = new Runtime(
			Object.fromEntries( [ "render", "physics", "audio", "ui" ].map( ( key ) => [ key, new FakePort() ] ) ) as never,
			new Registry(),
		);
		const sdf = runtime.Context.Sdf;

		await sdf.WhenMeshed();
		sdf.Load( null );
		sdf.TickLoading();
		sdf.Tick( [ 0, 0, 0, 0, 0, 0, 1 ] );
		const ready = vi.fn();
		sdf.SetFramePaused( true, { Token: 8, Ready: ready } );
		expect( ready ).toHaveBeenCalledOnce();
		sdf.SetFramePaused( false );
		expect( ready ).toHaveBeenCalledOnce();
		expect( [ sdf.Loaded, sdf.LoadError, sdf.TakeDynamic() ] ).toEqual( [ true, null, null ] );
		expect( () => sdf.Load( { Edits: [] } as never ) ).toThrow( "The scene's SDF world is part of the engine's Sdf module" );
		expect( () => sdf.Add( {} as never ) ).toThrow( "Add is part of the engine's Sdf module, which this project's build has not" );
		vi.doUnmock( "virtual:cse/part/SdfGameLogic" );
	} );
} );
