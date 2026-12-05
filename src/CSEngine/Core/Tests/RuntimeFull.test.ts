// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { SentCommands } from "./SentCommands";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Component } from "../Source/Engine/Core/Component";
import { MeshRenderer } from "../Source/Engine/Components/MeshRenderer";
import { StaticBody } from "../Source/Engine/Components/Physics/PhysicsBodies";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { Meshes, Shapes } from "../Source/Engine/Core/Shapes";
import {
	CSGameLogicRuntime,
} from "../Source/Engine/Runtime/GameLogicRuntime";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { FVec2 } from "../Source/Engine/Math/Vec2";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import {
	EGameLogicMsg,
	EInputEvtType,
	EMenuMode,
	EPhysOpType,
	EPhysState,
	ERenderMsg,
	ERendOpType,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import { CSUiController } from "../Source/Workers/Ui/UiController";
import { FakePort, Harness, tick } from "./Harness";
import { SilenceConsole } from "./helpers";

afterEach( () => {
	vi.useRealTimers();
} );

const Scene = ( id: string, entities: ReturnType<typeof Ent>[] = [] ) => ( {
	id,
	name: id,
	description: "",
	entities,
} );
const messages = ( port: FakePort, type: EUiMsg ) => ( port.sent as {
	type: EUiMsg;
}[] ).filter( ( m ) => m.type === type ) as unknown as Record<
	string,
	unknown
>[];

describe( "GameLogicRuntime - the corners", () => {
	it(
		"takes input from the main thread, and ignores other main-thread "
			+ "messages",
		async () => {
			const harness = new Harness(
				new SceneRegistry().Register( Scene( "a" ) ),
			);
			await harness.BootToScene();
			harness.ui.Receive( { type: EUiMsg.SetCapture, enabled: true } );

			harness.runtime.HandleMainMessage(
				{
					type: EGameLogicMsg.Input,
					event: { kind: EInputEvtType.KeyDown, code: "KeyW" },
				},
			);
			expect( harness.runtime.Context.Input.IsKeyDown( "KeyW" ) )
				.toBe( true );
			harness.runtime.HandleMainMessage(
				{ type: EGameLogicMsg.Init } as never,
			);
			expect( harness.runtime.Context.Input.IsKeyDown( "KeyW" ) )
				.toBe( true );
		},
	);

	it( "SetFixedDelta changes the step the scripts see", async () => {
		const harness = new Harness(
			new SceneRegistry().Register( Scene( "a" ) ),
		);
		harness.runtime.SetFixedDelta( 0.02 );
		expect( harness.runtime.Context.Time.FixedDelta ).toBe( 0.02 );
		expect( harness.runtime.Context.Physics.FixedDelta ).toBe( 0.02 );
	} );

	it( "an asset-loaded notice from the renderer is accepted", async () => {
		const harness = new Harness(
			new SceneRegistry().Register( Scene( "a" ) ),
		);
		await harness.BootToScene();
		expect(
			() => harness.render.Receive(
				{ type: ERenderMsg.AssetLoaded, entityId: 1 },
			),
		).not.toThrow();
	} );

	it( "boots only once", async () => {
		const harness = new Harness(
			new SceneRegistry().Register( Scene( "a" ) ),
		);
		await harness.BootToScene();
		const loads = messages( harness.ui, EUiMsg.LoadFinished ).length;
		await harness.runtime.Boot();
		expect( messages( harness.ui, EUiMsg.LoadFinished ) )
			.toHaveLength( loads );
	} );

	it(
		"with no scenes registered it reports that instead of loading",
		async () => {
			const harness = new Harness( new SceneRegistry() );
			await harness.runtime.Boot();
			expect( messages( harness.ui, EUiMsg.LoadFailed )[0] )
				.toMatchObject( { message: "No scenes are registered." } );
		},
	);

	it(
		"waits for the renderer before it asks for anything else, then for "
			+ "physics",
		async () => {
			const harness = new Harness(
				new SceneRegistry().Register( Scene( "a" ) ),
			);
			const boot = harness.runtime.Boot();
			await tick();
			expect(
				messages( harness.ui, EUiMsg.LoadProgress )
					.map( ( m ) => m["label"] ),
			).toEqual( ["Starting renderer…"] );

			harness.render.Receive( { type: ERenderMsg.Ready } );
			await tick();
			expect(
				messages( harness.ui, EUiMsg.LoadProgress ).at( -1 )!["label"],
			)
				.toContain( "Starting physics" );

			harness.physics.Receive( { state: EPhysState.Ready } );
			await harness.Pump();
			await boot;
			expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBe( "a" );
		},
	);

	it(
		"gives up waiting for physics after 30 s, says so in the log, and "
			+ "loads the scene anyway",
		async () => {
			vi.useFakeTimers();
			const log = SilenceConsole();
			const harness = new Harness(
				new SceneRegistry().Register( Scene( "a" ) ),
			);
			const boot = harness.runtime.Boot();
			harness.render.Receive( { type: ERenderMsg.Ready } );
			await vi.advanceTimersByTimeAsync( 30_000 );
			// physics never answers the reset either
			await vi.advanceTimersByTimeAsync( 15_000 );
			// The renderer also never answers the final shader barrier.
			await vi.advanceTimersByTimeAsync( 30_000 );
			await boot;

			expect( String( log.error.mock.calls[0]![0] ) )
				.toContain( "physics did not come up within 30 s" );
			expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBe( "a" );
		},
	);

	it( "tells the player when physics failed to load", async () => {
		const harness = new Harness(
			new SceneRegistry().Register( Scene( "a" ) ),
		);
		const boot = harness.runtime.Boot();
		harness.render.Receive( { type: ERenderMsg.Ready } );
		harness.physics.Receive( { state: EPhysState.Failed, message: "404" } );
		await harness.Pump();
		await boot;
		expect( messages( harness.ui, EUiMsg.Toast )[0]!["message"] )
			.toContain( "Physics failed to load" );
	} );

	it(
		"overlap events about entities that no longer exist, or an entity with "
			+ "itself, are dropped",
		async () => {
			class Probe extends Component {
				public hits = 0;

				public override OnCollisionEnter(): void {
					this.hits++;
				}
			}
			const harness = new Harness(
				new SceneRegistry().Register(
					Scene( "a", [Ent( "A", [Comp( Probe )] )] ),
				),
			);
			await harness.BootToScene();
			const a = harness.runtime.Context.World.FindByName( "A" )!;

			harness.Step( [], [], [a.Id, 99999, 1] );
			harness.Step( [], [], [a.Id, a.Id, 1] );
			expect( a.GetComponent( Probe )!.hits ).toBe( 0 );
		},
	);

	it(
		"physics steps that arrive while a scene is loading are ignored",
		async () => {
			class Probe extends Component {
				public steps = 0;

				public override OnPhysicsUpdate(): void {
					this.steps++;
				}
			}
			const harness = new Harness(
				new SceneRegistry().Register(
					Scene( "a", [Ent( "A", [Comp( Probe )] )] ),
				)
					.Register( Scene( "b" ) ),
			);
			await harness.BootToScene();
			const probe = harness.runtime.Context.World.FindByName( "A" )!
				.GetComponent( Probe )!;

			harness.Step( [] );
			expect( probe.steps ).toBe( 1 );

			// loading starts (synchronously up to its first await)
			harness.ui.Receive( { type: EUiMsg.LoadScene, sceneId: "b" } );
			expect( harness.runtime.Context.Scenes.IsLoading ).toBe( true );
			harness.Step( [] );
			expect( probe.steps ).toBe( 1 );
			await harness.Pump();
		},
	);

	it(
		"frame requests during a scene load are answered with an empty frame, "
			+ "so the renderer keeps asking",
		async () => {
			const harness = new Harness(
				new SceneRegistry().Register( Scene( "a" ) )
					.Register( Scene( "b" ) ),
			);
			await harness.BootToScene();
			harness.ClearSent();

			harness.ui.Receive( { type: EUiMsg.LoadScene, sceneId: "b" } );
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 41 },
			);
			const frame = harness.render.sent.find(
				( m ) => ( m as {
					operation: ERendOpType;
				} ).operation === ERendOpType.Frame,
			) as { frameId: number; entityCount: number; buffer: ArrayBuffer; };
			// empty: no poses, no camera
			expect( frame ).toMatchObject( { frameId: 41, entityCount: 0 } );
			expect( frame.buffer.byteLength ).toBe( 0 );
			await harness.Pump();
		},
	);

	it(
		"an engine-level failure while building a frame is logged and still "
			+ "answered",
		async () => {
			const log = SilenceConsole();
			const harness = new Harness(
				new SceneRegistry().Register( Scene( "a" ) ),
			);
			await harness.BootToScene();
			harness.runtime.Context.Render.MainCamera = { GetPose: () => {
				throw new Error( "camera exploded" );
			} };
			harness.ClearSent();

			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 7 },
			);
			expect( harness.render.sent[0] )
				.toMatchObject(
					{
						operation: ERendOpType.Frame,
						frameId: 7,
						entityCount: 0,
						buffer: new ArrayBuffer( 0 ),
					},
				);
			expect( String( log.error.mock.calls[0]![0] ) )
				.toContain( "camera exploded" );
		},
	);

	it(
		"physics commands queued by scripts leave in one batch per step",
		async () => {
			const harness = new Harness(
				new SceneRegistry().Register( Scene( "a" ) ),
			);
			await harness.BootToScene();
			harness.runtime.Context.Physics.SetAwake( 1, true );
			harness.runtime.Context.Physics.SetAwake( 2, true );
			harness.ClearSent();

			harness.Step( [] );
			const batches = harness.physics.sent;
			expect( batches ).toHaveLength( 1 );
			expect( SentCommands( batches[0] ).map( ( c ) => c.operation ) )
				.toEqual( [EPhysOpType.SetAwake, EPhysOpType.SetAwake] );
		},
	);
} );

describe( "SceneManager - an SDF scene", () => {
	const SdfScene = ( entities: ReturnType<typeof Ent>[] = [] ) => ( {
		...Scene( "sdf", entities ),
		sdf: {
			Base: { Url: "level.sdf" },
			Start: [ 1, 2, 3 ] as [ number, number, number ],
		},
	} );
	const sdfSent = ( harness: Harness ) => harness.sdf.sent as Array<{
		Type: string;
		Epoch?: number;
		Focus?: number[];
	}>;

	it(
		"spawns its entities once the area around the start is meshed, and "
			+ "meshes it meanwhile",
		async () => {
			const harness = new Harness(
				new SceneRegistry().Register( SdfScene( [ Ent( "A", [] ) ] ) ),
			);

			await harness.BootToScene();
			const world = harness.runtime.Context.World;

			expect(
				messages( harness.ui, EUiMsg.LoadProgress ).at( -1 )!["label"],
			).toBe( "Building the SDF world…" );
			expect( world.FindByName( "A" ) ).toBeUndefined();

			// frames while loading: the SDF worker meshes around the start
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 1 },
			);
			expect( sdfSent( harness ).at( -1 ) )
				.toMatchObject( { Type: "tick", Focus: [ 1, 2, 3 ] } );

			const epoch = sdfSent( harness )
				.find( ( m ) => m.Type === "load" )!.Epoch;

			harness.sdf.Receive(
				{ Type: "loaded", Epoch: epoch, Error: null },
			);
			harness.sdf.Receive( { Type: "meshed", Epoch: epoch } );
			await harness.Pump();
			expect( world.FindByName( "A" )?.Name ).toBe( "A" );
			expect( harness.runtime.Context.Scenes.CurrentSceneId )
				.toBe( "sdf" );
		},
	);

	it( "does not spawn entities when its SDF world fails to load", async () => {
		const log = SilenceConsole();
		const harness = new Harness(
			new SceneRegistry().Register( SdfScene( [Ent( "A", [] )] ) ),
		);

		await harness.BootToScene();
		harness.sdf.Receive( { Type: "loaded", Epoch: 1, Error: "HTTP 404" } );
		await harness.Pump();
		expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBeNull();
		expect( harness.runtime.Context.World.FindByName( "A" ) )
			.toBeUndefined();
		expect( messages( harness.ui, EUiMsg.LoadFailed ).at( -1 ) )
			.toMatchObject( { message: "The SDF world failed to load: HTTP 404" } );
		expect( log.error.mock.calls.some(
			( c ) => String( c[0] ).includes( "HTTP 404" ),
		) ).toBe( true );
	} );

	it( "doesn't wait without an SDF worker", async () => {
		const ports = { render: 0, physics: 0, audio: 0, ui: 0 };
		const runtime = new CSGameLogicRuntime(
			Object.fromEntries( Object.keys( ports ).map(
				( key ) => [ key, new FakePort() ],
			) ) as never,
			new SceneRegistry(),
		);

		await runtime.Context.Sdf.WhenMeshed();
		expect( runtime.Context.Sdf.Loaded ).toBe( false );
	} );

	it( "keeps a slow SDF load pending until collisions are ready", async () => {
		vi.useFakeTimers();
		const harness = new Harness(
			new SceneRegistry().Register( SdfScene( [Ent( "A", [] )] ) ),
		);
		const boot = harness.runtime.Boot();
		harness.render.Receive( { type: ERenderMsg.Ready } );
		harness.physics.Receive( { state: EPhysState.Ready } );
		for ( let i = 0; i < 10; i++ ) {
			await vi.advanceTimersByTimeAsync( 0 );
			harness.AckSyncs();
		}
		await vi.advanceTimersByTimeAsync( 31_000 );
		expect( harness.runtime.Context.Scenes.IsLoading ).toBe( true );
		expect( harness.runtime.Context.World.FindByName( "A" ) )
			.toBeUndefined();
		expect( messages( harness.ui, EUiMsg.LoadFinished ) ).toHaveLength( 0 );
		expect( messages( harness.ui, EUiMsg.LoadProgress ).at( -1 ) )
			.toMatchObject( { label: "Still building the SDF world…" } );
		harness.sdf.Receive( { Type: "loaded", Epoch: 1, Error: null } );
		harness.sdf.Receive( { Type: "meshed", Epoch: 1 } );
		for ( let i = 0; i < 10; i++ ) {
			await vi.advanceTimersByTimeAsync( 0 );
			harness.AckSyncs();
		}
		await boot;
		expect( harness.runtime.Context.World.FindByName( "A" )?.Name )
			.toBe( "A" );
		expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBe( "sdf" );
	} );

	it( "fails safely when the SDF worker never becomes ready", async () => {
		vi.useFakeTimers();

		SilenceConsole();
		const harness = new Harness(
			new SceneRegistry().Register( SdfScene() ),
		);
		const boot = harness.runtime.Boot();

		harness.render.Receive( { type: ERenderMsg.Ready } );
		harness.physics.Receive( { state: EPhysState.Ready } );
		for ( let i = 0; i < 10; i++ ) {
			await vi.advanceTimersByTimeAsync( 0 );
			harness.AckSyncs();
		}
		await vi.advanceTimersByTimeAsync( 300_000 );
		await vi.advanceTimersByTimeAsync( 1_000 );
		// No entity or shader-startup stage is reached after this failure.
		harness.AckSyncs();
		await vi.advanceTimersByTimeAsync( 1_000 );
		harness.AckSyncs();
		await boot;
		expect( messages( harness.ui, EUiMsg.LoadFailed ).at( -1 ) )
			.toMatchObject( { message: "The SDF world did not become ready in time." } );
		expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBeNull();
		expect( harness.runtime.Context.Scenes.IsLoading ).toBe( false );
	} );

	it.each( [false, true] )(
		"handles a late SDF view acknowledgement (arrives: %s)",
		async ( acknowledges ) => {
			vi.useFakeTimers();
			SilenceConsole();
			const harness = new Harness(
				new SceneRegistry().Register( SdfScene( [Ent( "A", [] )] ) ),
			);
			const boot = harness.runtime.Boot();

			harness.render.Receive( { type: ERenderMsg.Ready } );
			harness.physics.Receive( { state: EPhysState.Ready } );
			for ( let i = 0; i < 10; i++ ) {
				await vi.advanceTimersByTimeAsync( 0 );
				harness.AckSyncs();
			}
			harness.sdf.Receive( { Type: "loaded", Epoch: 1, Error: null } );
			harness.sdf.Receive( { Type: "meshed", Epoch: 1 } );
			if ( acknowledges ) {
				await vi.advanceTimersByTimeAsync( 31_000 );
				expect( harness.runtime.Context.World.FindByName( "A" ) )
					.toBeUndefined();
				const progress = messages( harness.ui, EUiMsg.LoadProgress );
				expect( progress.at( -1 ) ).toMatchObject( {
					label: "Still preparing the SDF view…",
				} );
				for ( let i = 0; i < 10; i++ ) {
					harness.AckSyncs();
					await vi.advanceTimersByTimeAsync( 0 );
				}
				await boot;
				expect( harness.runtime.Context.Scenes.CurrentSceneId )
					.toBe( "sdf" );
				expect( harness.runtime.Context.World.FindByName( "A" )?.Name )
					.toBe( "A" );
				return;
			}
			await vi.advanceTimersByTimeAsync( 300_000 );
			await vi.advanceTimersByTimeAsync( 1_000 );
			// The final barrier has the same deadline after startup.
			await vi.advanceTimersByTimeAsync( 30_000 );
			await boot;
			expect( messages( harness.ui, EUiMsg.LoadFailed ).at( -1 ) )
				.toMatchObject( { message: "The SDF view did not become ready in time." } );
			expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBeNull();
			expect( harness.runtime.Context.World.FindByName( "A" ) )
				.toBeUndefined();
		},
	);
} );

describe( "SceneManager - the corners", () => {
	it( "hydrates authored engine vector axes before Awake", async () => {
		class VectorProbe extends Component {
			public Offset = new FVec3( 1, 2, 3 );

			public Planar = new FVec2( 1, 2 );
			public Plain = { X: 0, Y: 0, Z: 0 };
			public AwakeLength = -1;

			public override Awake(): void {
				this.AwakeLength = this.Offset instanceof FVec3
					? this.Offset.Length() : -1;
			}
		}
		const offset = { X: 3, Y: 4, Z: 12 };
		const planar = { X: 3, Y: 4 };
		const plain = { X: 5, Y: 6, Z: 7 };
		const harness = new Harness( new SceneRegistry().Register( Scene( "a", [
			Ent( "Authored", [{ type: VectorProbe, props: { Offset: offset, Planar: planar, Plain: plain } }], { localEntityId: "authored" } ),
			Ent( "Default", [Comp( VectorProbe )] ),
		] ) ) );
		await harness.BootToScene();
		const { World, Scenes } = harness.runtime.Context;
		const probe = World.FindByName( "Authored" )!.GetComponent( VectorProbe )!;
		expect( probe.AwakeLength ).toBe( 13 );
		expect( probe.Offset ).toBeInstanceOf( FVec3 );
		expect( probe.Planar ).toBeInstanceOf( FVec2 );
		probe.Planar.X = 99;
		expect( planar.X ).toBe( 3 );
		const capturePlanar = () => Scenes.CaptureInspectorField( "a", 0, "authored", "VectorProbe", "Planar" );
		const planarSnapshot = capturePlanar();
		expect( planarSnapshot ).toEqual( { value: { X: 99, Y: 4 } } );
		Object.defineProperty( probe.Planar, "Y", {
			get: () => {
				throw new Error( "getter executed" );
			},
		} );
		expect( capturePlanar() ).toBeNull();
		expect( planarSnapshot ).toEqual( { value: { X: 99, Y: 4 } } );
		expect( probe.Plain ).not.toBeInstanceOf( FVec3 );
		expect( World.FindByName( "Default" )!.GetComponent( VectorProbe )!.Offset )
			.toEqual( new FVec3( 1, 2, 3 ) );
		probe.Offset.X = 99;
		expect( offset.X ).toBe( 3 );
		const capture = () => Scenes.CaptureInspectorField( "a", 0, "authored", "VectorProbe", "Offset" );
		const snapshot = capture();
		expect( snapshot ).toEqual( { value: { X: 99, Y: 4, Z: 12 } } );
		probe.Offset.Z = Number.NaN;
		expect( capture() ).toBeNull();
		expect( snapshot ).toEqual( { value: { X: 99, Y: 4, Z: 12 } } );
		Object.defineProperty( probe.Offset, "Z", { get: () => { throw new Error( "getter executed" ); } } );
		expect( capture() ).toBeNull();
	} );

	it( "reads a changed own field only from the requested authored scene and entity", async () => {
		class InspectorProbe extends Component {
			public Value = "initial";
			public Nested: unknown = { values: [1, { enabled: false }] };
			public get Unsafe(): never { throw new Error( "getter executed" ); }
		}
		const harness = new Harness( new SceneRegistry().Register( Scene( "a", [
			Ent( "Probe", [Comp( InspectorProbe )], { localEntityId: "probe" } ),
		] ) ) );
		await harness.BootToScene();
		const { Scenes, World } = harness.runtime.Context;
		World.FindByName( "Probe" )!.GetComponent( InspectorProbe )!.Value = "changed";
		expect( Scenes.CaptureInspectorField( "a", 0, "probe", "InspectorProbe", "Value" ) ).toEqual( { value: "changed" } );
		expect( Scenes.CaptureInspectorField( "b", 0, "probe", "InspectorProbe", "Value" ) ).toBeNull();
		expect( Scenes.CaptureInspectorField( "a", 0, "other", "InspectorProbe", "Value" ) ).toBeNull();
		expect( Scenes.CaptureInspectorField( "a", 0, "probe", "InspectorProbe", "Unsafe" ) ).toBeNull();
		const reply = { postMessage: vi.fn(), close: vi.fn() };
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.CaptureInspectorField,
			reply: reply as unknown as MessagePort,
			request: { sceneId: "a", sourceIndex: 0, localEntityId: "probe", componentName: "InspectorProbe", field: "Value" },
		} );
		expect( reply.postMessage ).toHaveBeenCalledExactlyOnceWith( { value: "changed" } );
		expect( reply.close ).toHaveBeenCalledOnce();
		const probe = World.FindByName( "Probe" )!.GetComponent( InspectorProbe )!;
		const readNested = () => Scenes.CaptureInspectorField( "a", 0, "probe", "InspectorProbe", "Nested" );
		const snapshot = readNested();
		expect( snapshot ).toEqual( { value: { values: [1, { enabled: false }] } } );
		const original = probe.Nested as { values: unknown[] };
		original.values.push( 2 );
		expect( snapshot ).toEqual( { value: { values: [1, { enabled: false }] } } );
		original.values.push( original );
		expect( readNested() ).toBeNull();
		probe.Nested = { get key() { throw new Error( "getter executed" ); } };
		expect( readNested() ).toBeNull();
		probe.Nested = Array( 1024 ).fill( true );
		expect( readNested() ).toBeNull();
	} );

	it( "captures only surviving authored poses in Blender axes", async () => {
		const harness = new Harness( new SceneRegistry()
			.Register( Scene( "a", [
				Ent( "First", [], { position: [2, 3, -4] } ),
				Ent( "Second", [], { localEntityId: "actor" } ),
				Ent( "Group", [], { hasTransform: false } ),
			] ) )
			.Register( Scene( "b" ) ) );
		const { Scenes, World } = harness.runtime.Context;
		expect( Scenes.CaptureAuthoredPoses() ).toBeNull();
		await harness.BootToScene();

		const lookup = vi.spyOn( World, "Get" );

		try {
			expect( Scenes.CaptureAuthoredPoses( "b" ) ).toEqual( {
				sceneId: "a", sceneMismatch: true, entities: [],
			} );
			expect( lookup ).not.toHaveBeenCalled();
		} finally {
			lookup.mockRestore();
		}
		const transform = vi.spyOn( World.FindByName( "Second" )!, "Transform", "get" );

		try {
			expect( Scenes.CaptureAuthoredPoses( "a", true ) ).toEqual( {
				sceneId: "a", membershipOnly: true, entities: [
					{ sourceIndex: 0 },
					{ sourceIndex: 1, localEntityId: "actor" },
				],
			} );
			expect( transform ).not.toHaveBeenCalled();
		} finally {
			transform.mockRestore();
		}
		const versioned = Scenes.CaptureAuthoredPoses( "a", true, "" );
		const revision = ( versioned as { membershipRevision?: string } )?.membershipRevision;

		expect( revision ).toEqual( expect.any( String ) );
		expect( Scenes.CaptureAuthoredPoses( "a", true, revision ) ).toEqual( {
			sceneId: "a", membershipOnly: true, membershipRevision: revision,
			membershipUnchanged: true, entities: [],
		} );
		const first = Scenes.CaptureAuthoredPoses();
		expect( Scenes.CaptureAuthoredPoses( "a" ) ).toEqual( first );
		expect( first ).toEqual( {
			sceneId: "a",
			entities: [
				{ sourceIndex: 0, pose: [2, 4, 3, 0, 0, 0, 1] },
				{ sourceIndex: 1, localEntityId: "actor",
					pose: [0, 0, 0, 0, 0, 0, 1] },
			],
		} );
		World.FindByName( "First" )!.Destroy();
		World.Spawn( Ent( "First", [], { localEntityId: "actor" } ) );
		World.FindByName( "Second" )!.Transform.Position.Set( 6, 7, 8 );
		expect( Scenes.CaptureAuthoredPoses()?.entities ).toEqual( [
			{ sourceIndex: 1, localEntityId: "actor",
				pose: [6, 7, 8, 0, 0, 0, 1] },
		] );
		expect( first?.entities[1]?.pose ).toEqual( [0, 0, 0, 0, 0, 0, 1] );
		expect( Scenes.CaptureAuthoredPoses( "a", true ) ).toEqual( {
			sceneId: "a", membershipOnly: true,
			entities: [{ sourceIndex: 1, localEntityId: "actor" }],
		} );

		const changed = Scenes.CaptureAuthoredPoses( "a", true, revision );

		expect( changed ).toEqual( {
			sceneId: "a", membershipOnly: true, membershipRevision: expect.any( String ),
			entities: [{ sourceIndex: 1, localEntityId: "actor" }],
		} );
		expect( ( changed as { membershipRevision?: string } )?.membershipRevision ).not.toBe( revision );
		const changedRevision = ( changed as { membershipRevision?: string } )?.membershipRevision;

		changed!.entities.length = 0;
		expect( Scenes.CaptureAuthoredPoses( "a", true, "" )?.entities ).toEqual( [
			{ sourceIndex: 1, localEntityId: "actor" },
		] );
		expect( Scenes.CaptureAuthoredPoses( "a", true, changedRevision ) ).toMatchObject( {
			membershipUnchanged: true, entities: [],
		} );
		const reply = { postMessage: vi.fn(), close: vi.fn() };
		const request = {
			type: EGameLogicMsg.CaptureAuthoredPoses,
			reply: reply as unknown as MessagePort,
		} as const;

		harness.runtime.HandleMainMessage( request );
		expect( reply.postMessage ).toHaveBeenLastCalledWith(
			Scenes.CaptureAuthoredPoses(),
		);
		expect( reply.close ).toHaveBeenCalledOnce();
		const loading = Scenes.Load( "b" );

		expect( Scenes.CaptureAuthoredPoses() ).toBeNull();
		expect( Scenes.CaptureAuthoredPoses( "a" ) ).toBeNull();
		harness.runtime.HandleMainMessage( request );
		expect( reply.postMessage ).toHaveBeenLastCalledWith( null );
		await harness.Pump();
		await loading;
		expect( Scenes.CaptureAuthoredPoses() ).toEqual( {
			sceneId: "b", entities: [],
		} );
		const reload = Scenes.Load( "a" );

		await harness.Pump();
		await reload;
		expect( Scenes.CaptureAuthoredPoses( "a", true, revision ) ).toEqual( {
			sceneId: "a", membershipOnly: true, membershipRevision: expect.any( String ),
			entities: [{ sourceIndex: 0 }, { sourceIndex: 1, localEntityId: "actor" }],
		} );
		expect( ( Scenes.CaptureAuthoredPoses( "a", true, "" ) as { membershipRevision?: string } )?.membershipRevision ).not.toBe( revision );
	} );

	it( "truncates cached membership when a trailing authored entity is destroyed", async () => {
		const harness = new Harness( new SceneRegistry().Register( Scene( "a", [
			Ent( "First", [], { localEntityId: "first" } ),
			Ent( "Last", [], { localEntityId: "last" } ),
		] ) ) );
		const { Scenes, World } = harness.runtime.Context;

		await harness.BootToScene();
		const initial = Scenes.CaptureAuthoredPoses( "a", true, "" );
		const revision = ( initial as { membershipRevision?: string } )?.membershipRevision;

		expect( initial ).toMatchObject( {
			sceneId: "a", membershipOnly: true,
			entities: [
				{ sourceIndex: 0, localEntityId: "first" },
				{ sourceIndex: 1, localEntityId: "last" },
			],
		} );
		expect( revision ).toEqual( expect.any( String ) );

		World.FindByName( "Last" )!.Destroy();
		const changed = Scenes.CaptureAuthoredPoses( "a", true, revision );

		expect( changed ).toEqual( {
			sceneId: "a", membershipOnly: true,
			membershipRevision: expect.any( String ),
			entities: [{ sourceIndex: 0, localEntityId: "first" }],
		} );
		expect( ( changed as { membershipRevision?: string } )?.membershipRevision )
			.not.toBe( revision );
	} );

	it( "loads a Blender scene with matching world gravity, visual box, and collider", async () => {
		const entity = Ent( "Platform", [
			Comp( MeshRenderer, { Mesh: Meshes.Box( 2, 4, 1 ) } ),
			Comp( StaticBody, { Shape: Shapes.Box( 2, 4, 1 ) } ),
		], { position: [3, 5, 7], rotation: [0, 0, 1, 0] } );
		const source = {
			...Scene( "blender", [entity] ),
			coordinateVersion: 2 as const,
			gravity: [0, 0, -12] as [number, number, number],
		};
		const harness = new Harness( new SceneRegistry().Register( source ) );
		await harness.BootToScene();
		const context = harness.runtime.Context;
		expect( context.Physics.Gravity.ToTuple() ).toEqual( [0, 0, -12] );
		const loaded = context.World.FindByName( "Platform" )!;
		expect( loaded.LegacyTransform.Position.ToTuple() ).toEqual( [3, 7, -5] );
		expect( loaded.LegacyTransform.Rotation.ToTuple() ).toEqual( [0, 1, 0, 0] );
		expect( loaded.GetComponent( MeshRenderer )?.Mesh ).toEqual( Meshes.Box( 2, 4, 1 ) );
		expect( loaded.GetComponent( StaticBody )?.Shape ).toEqual( Shapes.Box( 2, 4, 1 ) );
		expect( source.gravity ).toEqual( [0, 0, -12] );
		expect( entity.position ).toEqual( [3, 5, 7] );
	} );

	it( "keeps loading open after startup until the final scene shader acknowledgement", async () => {
		const harness = new Harness(
			new SceneRegistry().Register( Scene( "a" ) )
				.Register( Scene( "b", [ Ent( "B", [] ) ] ) ),
		);

		await harness.BootToScene();
		harness.ClearSent();
		harness.ui.sent.length = 0;
		const loading = harness.runtime.Context.Scenes.Load( "b" );

		await tick();
		harness.AckSyncs();
		let shaderSync: { token: number; } | undefined;

		await vi.waitFor( () => {
			shaderSync = ( harness.render.sent as Array<{
				operation: ERendOpType; shaders?: boolean; token: number;
			}> ).find( ( command ) => command.operation === ERendOpType.Sync && command.shaders );
			expect( shaderSync ).toBeDefined();
		} );
		expect( harness.runtime.Context.World.FindByName( "B" ) ).toBeDefined();
		expect( harness.runtime.Context.Scenes.IsLoading ).toBe( true );
		expect( messages( harness.ui, EUiMsg.LoadFinished ) ).toHaveLength( 0 );
		harness.render.Receive( { type: ERenderMsg.SyncAck, token: shaderSync!.token } );
		await loading;
		expect( harness.runtime.Context.Scenes.IsLoading ).toBe( false );
		expect( messages( harness.ui, EUiMsg.LoadFinished ) ).toHaveLength( 1 );
	} );

	it( "an unknown scene id is reported, not loaded", async () => {
		const harness = new Harness(
			new SceneRegistry().Register( Scene( "a" ) ),
		);
		await harness.BootToScene();
		await harness.runtime.Context.Scenes.Load( "nope" );
		expect( messages( harness.ui, EUiMsg.LoadFailed ).at( -1 ) )
			.toMatchObject(
				{ sceneId: "nope", message: "Unknown scene \"nope\"." },
			);
		expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBe( "a" );
	} );

	it( "a second load request while one is running is ignored", async () => {
		const harness = new Harness(
			new SceneRegistry().Register( Scene( "a" ) )
				.Register( Scene( "b" ) )
				.Register( Scene( "c" ) ),
		);
		await harness.BootToScene();
		const first = harness.runtime.Context.Scenes.Load( "b" );
		const second = harness.runtime.Context.Scenes.Load( "c" );
		await harness.Pump();
		await Promise.all( [first, second] );
		expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBe( "b" );
	} );

	it(
		"carries on when physics/render do not acknowledge the reset in time, "
			+ "with a warning",
		async () => {
			vi.useFakeTimers();
			const log = SilenceConsole();
			const harness = new Harness(
				new SceneRegistry().Register( Scene( "a" ) ),
			);
			const boot = harness.runtime.Boot();
			harness.render.Receive( { type: ERenderMsg.Ready } );
			harness.physics.Receive( { state: EPhysState.Ready } );
			// nobody acks the reset
			await vi.advanceTimersByTimeAsync( 10_000 );
			await vi.advanceTimersByTimeAsync( 1_000 );
			await vi.advanceTimersByTimeAsync( 30_000 );
			await boot;

			expect(
				log.warn.mock.calls.some(
					( c ) => String( c[0] )
						.includes( "did not acknowledge the reset in time" ),
				),
			).toBe( true );
			expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBe( "a" );
		},
	);

	it(
		"a scene that fails to build is reported and the manager is usable "
			+ "again afterwards",
		async () => {
			const log = SilenceConsole();
			class Broken extends Component {
				public constructor() {
					super(); throw new Error( "bad component" );
				}
			}
			const registry = new SceneRegistry().Register( Scene( "good" ) )
				.Register( Scene( "bad", [Ent( "X", [Comp( Broken )] )] ) );
			const harness = new Harness( registry );
			await harness.BootToScene();

			harness.ui.Receive( { type: EUiMsg.LoadScene, sceneId: "bad" } );
			await harness.Pump();
			expect( messages( harness.ui, EUiMsg.LoadFailed ).at( -1 ) )
				.toMatchObject( { sceneId: "bad", message: "bad component" } );
			expect( log.error ).toHaveBeenCalled();
			expect( harness.runtime.Context.Scenes.IsLoading ).toBe( false );

			harness.ui.Receive( { type: EUiMsg.LoadScene, sceneId: "good" } );
			await harness.Pump();
			expect( harness.runtime.Context.Scenes.CurrentSceneId )
				.toBe( "good" );
		},
	);

	it( "a non-Error failure is reported by its text", async () => {
		SilenceConsole();
		class Strange extends Component {
			public constructor() {
				super(); throw "just text";
			}
		}
		const harness = new Harness(
			new SceneRegistry().Register( Scene( "good" ) )
				.Register( Scene( "bad", [Ent( "X", [Comp( Strange )] )] ) ),
		);
		await harness.BootToScene();
		harness.ui.Receive( { type: EUiMsg.LoadScene, sceneId: "bad" } );
		await harness.Pump();
		expect( messages( harness.ui, EUiMsg.LoadFailed ).at( -1 ) )
			.toMatchObject( { message: "just text" } );
	} );

	it( "loads progress messages in chunks for big scenes", async () => {
		const entities = Array.from(
			{ length: 20 },
			( _, i ) => Ent( `E${ i }`, [] ),
		);
		const harness = new Harness(
			new SceneRegistry().Register( Scene( "big", entities ) ),
		);
		await harness.BootToScene();
		const labels = messages( harness.ui, EUiMsg.LoadProgress )
			.map( ( m ) => String( m["label"] ) );
		expect(
			labels.some( ( l ) => l.startsWith( "Creating entities (8/20)" ) ),
		).toBe( true );
		expect(
			labels.some( ( l ) => l.startsWith( "Creating entities (16/20)" ) ),
		).toBe( true );
	} );
} );

describe( "UiController - the corners", () => {
	function Controller() {
		const toMain: unknown[] = [],
			toGame: unknown[] = [];
		const ui = new CSUiController(
			( m ) => toMain.push( m ),
			( m ) => toGame.push( m ),
		);

		return { ui, toMain, toGame };
	}

	it(
		"after the player has played, a failed load / refused lock brings back "
			+ "the 'paused' menu rather than the start menu",
		() => {
			const { ui } = Controller();
			ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: true } );
			ui.OnGameLogicMessage(
				{ type: EUiMsg.LoadFailed, sceneId: "x", message: "boom" },
			);
			expect( ui.State.menu )
				.toMatchObject( { visible: true, mode: EMenuMode.Paused } );
		},
	);

	it(
		"ignores the init message (the worker shell handles it) and a resume "
			+ "click (the lock request already went out)",
		() => {
			const { ui, toMain, toGame } = Controller();
			const before = JSON.stringify( ui.State );
			toMain.length = 0;
			ui.OnMainMessage(
				{ type: EUiMsg.Init, gameLogicPort: {} as MessagePort },
			);
			ui.OnMainMessage( { type: EUiMsg.Resume } );
			expect( JSON.stringify( ui.State ) ).toBe( before );
			expect( toMain ).toEqual( [] );
			expect( toGame ).toEqual( [] );
		},
	);

	it(
		"losing the pointer lock while no game is running (still loading) does "
			+ "not open the menu",
		() => {
			const { ui } = Controller();
			ui.OnGameLogicMessage(
				{
					type: EUiMsg.LoadProgress,
					sceneId: "x",
					label: "…",
					fraction: 0.1,
				},
			);
			ui.OnMainMessage( { type: EUiMsg.PointerLock, locked: false } );
			expect( ui.State.menu.visible ).toBe( false );
		},
	);
} );
