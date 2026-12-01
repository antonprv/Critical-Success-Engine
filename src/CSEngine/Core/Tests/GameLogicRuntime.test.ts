// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import * as RuntimeApi from "../Source/Engine/Runtime/GameLogicRuntime";
import * as WorkersApi from "../Source/Workers/OrchestratorUtils/GameWorkers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as GameFramePauseModule from "../Source/Engine/Runtime/GameFramePause";
import * as GameFrameLoopModule from "../Source/Engine/Runtime/GameFrameLoop";
import * as GamePhysicsStepsModule from "../Source/Engine/Runtime/GamePhysicsSteps";
import * as GameRenderFramesModule from "../Source/Engine/Runtime/GameRenderFrames";
import * as GameStartupModule from "../Source/Engine/Runtime/GameStartup";
import { Trace } from "../Source/Engine/Diagnostics/Trace";
import { ESdfDynamicFlags, ESdfShape, type SdfAppliedState } from "@cse/sdf";

import { CreateRegistry, Harness } from "./Harness";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { FQuat } from "../Source/Engine/Math/Quat";
import { TRANSFORM_STRIDE } from "../Source/Workers/Protocol/TransformProtocol";
import { Component } from "../Source/Engine/Core/Component";
import { RigidBody } from "../Source/Engine/Components/Physics/PhysicsBodies";
import {
	PhysicsPoseBindings,
} from "../Source/Workers/Render/PhysicsPoseBindings";
import type {
	FGameLogicToRenderMessage,
} from "../Source/Workers/Protocol/RenderGameLogicProtocol";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import {
	Coin,
	ECoinHuntState,
	GameRules,
} from "../../../Templates/CoinHunt/Source/Scripts/CoinHunt";
import {
	MoverComponent,
} from "../Source/Engine/Components/Mover/MoverComponent";
import {
	EPhysOpType,
	EPhysState,
	EGameLogicMsg,
	EInputEvtType,
	ERenderMsg,
	ERendOpType,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";


describe( "GameLogicRuntime", () => {
	afterEach( () => Trace.Stop() );
	let harness: Harness;

	beforeEach( () => {
		harness = new Harness( CreateRegistry() );
	} );

	it( "forwards a physics pause acknowledgement", async () => {
		await harness.BootToScene();
		const received: number[] = [];

		harness.runtime.Context.Physics.OnPaused = ( token ) => {
			received.push( token );
		};
		harness.physics.Receive( { state: EPhysState.Paused, token: 42 } );
		expect( received ).toEqual( [42] );
	} );

	it( "acknowledges a new pause token while already paused", async () => {
		await harness.BootToScene();
		const ready = vi.fn();
		const input = vi.spyOn( harness.runtime.Context.Input, "SetFramePaused" );

		harness.runtime.OnFramePauseReady = ready;
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.SetFrameUpdatesPaused, paused: true,
		} );
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.AwaitPhysicsPause, token: 11,
		} );
		harness.physics.Receive( { state: EPhysState.Paused, token: 11 } );
		expect( input ).toHaveBeenCalledTimes( 1 );
		expect( ready ).not.toHaveBeenCalled();
		harness.sdf.Receive( { Type: "pause-ready", Token: 11 } );
		expect( ready ).toHaveBeenCalledExactlyOnceWith( 11 );
	} );

	it( "freezes frames after the matching physics pause barrier", async () => {
		await harness.BootToScene();
		const ready: number[] = [];
		const time = harness.runtime.Context.Time;

		harness.runtime.OnFramePauseReady = ( token ) => {
			ready.push( token );
		};
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.AwaitPhysicsPause, token: 1,
		} );
		harness.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 1 } );
		const before = time.FrameCount;
		const physicsBefore = time.PhysicsStepCount;

		harness.Step( [] );
		expect( time.PhysicsStepCount ).toBe( physicsBefore + 1 );
		harness.physics.Receive( { state: EPhysState.Paused, token: 9 } );
		harness.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 2 } );
		expect( time.FrameCount ).toBe( before + 1 );
		harness.physics.Receive( { state: EPhysState.Paused, token: 1 } );
		harness.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 3 } );
		expect( time.FrameCount ).toBe( before + 1 );
		expect( ready ).toEqual( [] );
		harness.sdf.Receive( { Type: "pause-ready", Token: 9 } );
		expect( ready ).toEqual( [] );
		harness.sdf.Receive( { Type: "pause-ready", Token: 1 } );
		expect( ready ).toEqual( [1] );

		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false,
		} );
		// The acknowledgement may arrive before the request on another port.
		harness.physics.Receive( { state: EPhysState.Paused, token: 2 } );
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.AwaitPhysicsPause, token: 2,
		} );
		expect( ready ).toEqual( [1] );
		harness.sdf.Receive( { Type: "pause-ready", Token: 2 } );
		expect( ready ).toEqual( [1, 2] );
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false,
		} );
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.AwaitPhysicsPause, token: 3,
		} );
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false,
		} );
		harness.physics.Receive( { state: EPhysState.Paused, token: 3 } );
		harness.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 4 } );
		expect( time.FrameCount ).toBe( before + 2 );
		expect( ready ).toEqual( [1, 2] );

		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.AwaitPhysicsPause, token: 4,
		} );
		harness.physics.Receive( { state: EPhysState.Paused, token: 4 } );
		expect( harness.sdf.sent.at( -1 ) ).toEqual( {
			Type: "set-paused", Paused: true, Token: 4,
		} );
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false,
		} );
		harness.sdf.Receive( { Type: "pause-ready", Token: 4 } );
		expect( ready ).toEqual( [1, 2] );
	} );

	it(
		"clears and ignores main-thread input while frame updates are paused",
		async () => {
			await harness.BootToScene();
			const input = harness.runtime.Context.Input;

			input.CapturePlayerInput = true;
			harness.runtime.HandleInput(
				{ kind: EInputEvtType.KeyDown, code: "KeyW" },
			);
			expect( input.IsKeyDown( "KeyW" ) ).toBe( true );
			harness.runtime.HandleMainMessage( {
				type: EGameLogicMsg.AwaitPhysicsPause, token: 14,
			} );
			harness.physics.Receive( { state: EPhysState.Paused, token: 14 } );
			expect( input.IsKeyDown( "KeyW" ) ).toBe( false );
			harness.runtime.HandleInput(
				{ kind: EInputEvtType.KeyDown, code: "KeyA" },
			);
			harness.runtime.HandleInput(
				{ kind: EInputEvtType.KeyUp, code: "KeyW" },
			);
			expect( input.IsKeyDown( "KeyA" ) ).toBe( false );
			harness.runtime.HandleMainMessage( {
				type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false,
			} );
			expect( input.CapturePlayerInput ).toBe( true );
			expect( input.IsKeyDown( "KeyA" ) ).toBe( false );
			harness.runtime.HandleInput(
				{ kind: EInputEvtType.KeyDown, code: "KeyA" },
			);
			expect( input.IsKeyDown( "KeyA" ) ).toBe( true );
		},
	);

	it( "does not queue touch actions during frame pause", async () => {
		await harness.BootToScene();
		const input = harness.runtime.Context.Input;

		input.CapturePlayerInput = true;
		input.SetTouch( "Jump", 1 );
		expect( input.ActionValue( "Jump" ) ).toBe( 1 );
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.AwaitPhysicsPause, token: 15,
		} );
		harness.physics.Receive( { state: EPhysState.Paused, token: 15 } );
		expect( input.ActionValue( "Jump" ) ).toBe( 0 );
		input.SetTouch( "Jump", 1 );
		expect( input.ActionValue( "Jump" ) ).toBe( 0 );
		expect( input.ActionJustPressed( "Jump" ) ).toBe( false );
		expect( input.ActionJustPressedPhysics( "Jump" ) ).toBe( false );
		harness.runtime.HandleMainMessage( {
			type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false,
		} );
		expect( input.ActionValue( "Jump" ) ).toBe( 0 );
		input.SetTouch( "Jump", 1 );
		expect( input.ActionValue( "Jump" ) ).toBe( 1 );
		expect( input.ActionJustPressed( "Jump" ) ).toBe( true );
	} );

	it( "suspends frame updates while answering render requests", async () => {
		let updates = 0;
		class Probe extends Component {
			public override Update(): void {
				updates++;
			}
		}
		const registry = new SceneRegistry().Register( {
			id: "probe", name: "Probe", description: "",
			entities: [Ent( "Probe", [Comp( Probe )] )],
		} );
		harness = new Harness( registry );
		await harness.BootToScene();
		let now = 1000;
		const clock = vi.spyOn( performance, "now" )
			.mockImplementation( () => now );

		try {
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 1 },
			);
			const time = harness.runtime.Context.Time;
			const tickSdf = vi.spyOn( harness.runtime.Context.Sdf, "Tick" );
			const pauseSdf = vi.spyOn(
				harness.runtime.Context.Sdf, "SetFramePaused",
			);
			const elapsed = time.Elapsed;
			const count = time.FrameCount;
			expect( updates ).toBe( 1 );
			harness.runtime.HandleMainMessage(
				{ type: EGameLogicMsg.SetFrameUpdatesPaused, paused: true },
			);
			harness.ClearSent();
			now += 5000;
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 2 },
			);
			expect( updates ).toBe( 1 );
			expect( time.Elapsed ).toBe( elapsed );
			expect( time.FrameCount ).toBe( count );
			expect( time.Delta ).toBe( 0 );
			expect( tickSdf ).not.toHaveBeenCalled();
			expect( pauseSdf.mock.calls ).toEqual( [[true, undefined]] );
			expect( harness.render.sent ).toContainEqual(
				expect.objectContaining( {
					operation: ERendOpType.Frame, frameId: 2,
				} ),
			);
			harness.runtime.HandleMainMessage(
				{ type: EGameLogicMsg.SetFrameUpdatesPaused, paused: false },
			);
			now += 5000;
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 3 },
			);
			expect( updates ).toBe( 2 );
			expect( tickSdf ).toHaveBeenCalledTimes( 1 );
			expect( pauseSdf.mock.calls ).toEqual(
				[[true, undefined], [false, undefined]],
			);
			expect( time.Delta ).toBe( 0 );
			expect( time.Elapsed ).toBe( elapsed );
		} finally {
			clock.mockRestore();
		}
	} );

	it(
		"loads the first scene, spawns its bodies and meshes, and hands "
			+ "control to the UI",
		async () => {
			await harness.BootToScene();

			expect( harness.UiMessages( EUiMsg.Scenes ) ).toHaveLength( 1 );
			expect( harness.UiMessages( EUiMsg.LoadFinished ) )
				.toHaveLength( 1 );
			expect( harness.runtime.Context.Scenes.CurrentSceneId )
				.toBe( "bouncing-ball" );

			const spawns = harness.AllPhysicsCommands()
				.filter( ( c ) => c.operation === EPhysOpType.SpawnBody );
			expect( spawns.length ).toBe( 2 ); // ground + ball
			expect(
				harness.render.sent.filter(
					( m ) => ( m as {
						operation: ERendOpType;
					} ).operation === ERendOpType.SpawnEntity,
				),
			).toHaveLength( 2 );
		},
	);

	it(
		"when the physics wasm fails to load, boot does not wait for it: the "
			+ "scene loads at once, with a warning",
		async () => {
			void harness.runtime.Boot();
			harness.render.Receive( { type: ERenderMsg.Ready } );
			harness.physics.Receive(
				{ state: EPhysState.Failed, message: "dotnet.js 404" },
			);
			await harness.Pump();

			expect( harness.runtime.Context.Scenes.CurrentSceneId )
				.toBe( "bouncing-ball" );
			expect( harness.runtime.Context.Physics.Failed ).toBe( true );
			expect(
				harness.UiMessages( EUiMsg.Toast )
					.some(
						( t ) => String( t["message"] )
							.includes( "Physics failed to load" ),
					),
			).toBe( true );
			// nothing is posted to a worker that will never answer
			expect( harness.physics.sent ).toHaveLength( 0 );

			// Scene switching keeps working (rendering + scripts), also without
			// waiting for acks that cannot come.
			harness.ui.Receive(
				{ type: EUiMsg.LoadScene, sceneId: "character-test" },
			);
			await harness.Pump();
			expect( harness.runtime.Context.Scenes.CurrentSceneId )
				.toBe( "character-test" );
		},
	);

	it(
		"runs Awake for everything before any Start, and hooks top to bottom",
		async () => {
			const log: string[] = [];
			class Probe extends Component {
				public Tag = "";

				public override Awake(): void {
					log.push( `awake:${ this.Tag }` );
				}

				public override Start(): void {
					log.push( `start:${ this.Tag }` );
				}

				public override Update(): void {
					log.push( `update:${ this.Tag }` );
				}

				public override OnPhysicsUpdate(): void {
					log.push( `physics:${ this.Tag }` );
				}

				public override OnDestroy(): void {
					log.push( `destroy:${ this.Tag }` );
				}
			}

			const registry = new SceneRegistry().Register( {
				id: "probe", name: "Probe", description: "", entities: [
					Ent(
						"A",
						[
							Comp( Probe, { Tag: "A1" } ),
							Comp( Probe, { Tag: "A2" } ),
						],
					),
					Ent( "B", [Comp( Probe, { Tag: "B1" } )] ),
				],
			} );
			harness = new Harness( registry );
			await harness.BootToScene();

			expect( log )
				.toEqual(
					[
						"awake:A1",
						"awake:A2",
						"awake:B1",
						"start:A1",
						"start:A2",
						"start:B1",
					],
				);

			log.length = 0;
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 1 },
			);
			expect( log ).toEqual( ["update:A1", "update:A2", "update:B1"] );

			log.length = 0;
			harness.Step( [] );
			expect( log ).toEqual( ["physics:A1", "physics:A2", "physics:B1"] );

			log.length = 0;
			harness.runtime.Context.World.FindByName( "A" )!.Destroy();
			harness.Step( [] );
			expect( log ).toContain( "physics:B1" );
			expect( log ).toContain( "destroy:A1" );
			expect( log ).toContain( "destroy:A2" );
			expect( log.indexOf( "destroy:A1" ) )
				.toBeLessThan( log.indexOf( "destroy:A2" ) );
		},
	);

	it( "answers frame requests with poses and the camera", async () => {
		await harness.BootToScene();
		harness.ClearSent();

		harness.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 7 } );

		const frame = harness.render.sent[0] as {
			operation: ERendOpType;
			frameId: number;
			entityCount: number;
			buffer: ArrayBuffer;
		};
		expect( frame.operation ).toBe( ERendOpType.Frame );
		expect( frame.frameId ).toBe( 7 );
		expect( frame.entityCount ).toBe( 2 );
		// the camera after the poses: there is one
		expect( new Float64Array( frame.buffer )[2 * TRANSFORM_STRIDE] )
			.toBe( 1 );
	} );

	it(
		"forwards the camera pose and its basis to SDF",
		async () => {
			await harness.BootToScene();
			const context = harness.runtime.Context;
			const rotation = FQuat.FromYawPitch( 0.7, -0.4 );
			const pose = {
				basis: "blender" as const,
				transform: [2, 3, 5, ...rotation.ToTuple()] as [
					number,
					number,
					number,
					number,
					number,
					number,
					number,
				],
				fov: 1,
			};
			const before = [...pose.transform];
			context.Render.MainCamera = { GetPose: () => pose };
			const tick = vi.spyOn( context.Sdf, "Tick" );
			harness.ClearSent();
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 9 },
			);
			const frame = harness.render.sent[0] as {
				buffer: ArrayBuffer;
				entityCount: number;
			};
			const values = [...new Float64Array( frame.buffer )]
				.slice(
					frame.entityCount * TRANSFORM_STRIDE + 1,
					frame.entityCount * TRANSFORM_STRIDE + 8,
				);
			values.forEach(
				( v, i ) => expect( v ).toBeCloseTo( pose.transform[i]!, 6 ),
			);
			expect( tick )
				.toHaveBeenLastCalledWith( pose.transform, "blender" );
			expect( pose.transform ).toEqual( before );
			const legacy = { transform: pose.transform, fov: pose.fov };

			context.Render.MainCamera = { GetPose: () => legacy };
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 10 },
			);
			expect( tick )
				.toHaveBeenLastCalledWith( legacy.transform, "legacy" );
		},
	);

	it( "traces logic and identifies loading replies", async () => {
		Trace.Start();
		await harness.BootToScene();
		const loading = vi.spyOn(
			harness.runtime.Context.Scenes, "IsLoading", "get",
		).mockReturnValue( true );

		harness.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 88 } );
		loading.mockRestore();
		harness.render.Receive( { type: ERenderMsg.FrameRequest, frameId: 89 } );
		const replies = harness.render.sent as FGameLogicToRenderMessage[];

		expect( replies.find( ( reply ) => reply.operation === ERendOpType.Frame
			&& reply.frameId === 88 ) ).toMatchObject( { loading: true } );
		expect( replies.find( ( reply ) => reply.operation === ERendOpType.Frame
			&& reply.frameId === 89 ) ).not.toHaveProperty( "loading" );
		const trace = Trace.Stop();
		const values = ( name: string ): number[] => {
			const result: number[] = [];

			for ( let at = 0; at < trace.Events.length; at += 4 ) {
				if ( trace.Names[trace.Events[at + 1]!] === name ) {
					result.push( trace.Events[at + 3]! );
				}
			}

			return result;
		};

		expect( values( "frame.logic" ).slice( -2 ) ).toEqual( [88, 89] );
		expect( values( "frame.loading" ).slice( -2 ) ).toEqual( [1, 0] );
		expect( trace.Names ).toContain( "scene.load.begin" );
		expect( trace.Names ).toContain( "scene.load.end" );
	} );

	it(
		"draws a step and a half behind the newest step, only forward",
		async () => {
			await harness.BootToScene();

			const time = harness.runtime.Context.Time;
			const frame = ( id: number ): void => harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: id },
			);

			for ( let i = 0; i < 12; i++ ) {
				harness.Step( [] );
			}
			// far behind (the first frames): there at once
			frame( 1 );
			expect( time.RenderStep ).toBe( time.PhysicsStepCount - 1.5 );

			// then with the frames, never past the newest step nor back
			let last = time.RenderStep;

			for ( let i = 0; i < 20; i++ ) {
				frame( 2 + i );
				expect( time.RenderStep ).toBeGreaterThanOrEqual( last );
				expect( time.RenderStep )
					.toBeLessThanOrEqual( time.PhysicsStepCount );
				last = time.RenderStep;
			}
		},
	);

	it(
		"sends only poses that changed since the last frame (a still entity "
			+ "costs nothing)",
		async () => {
			await harness.BootToScene();
			harness.ClearSent();
			let last: ArrayBuffer | null = null;
			const frame = ( id: number, buffers?: ArrayBuffer[] ) => {
				harness.render.Receive(
					{ type: ERenderMsg.FrameRequest, frameId: id, buffers },
				);
				const sent = harness.render.sent.at( -1 ) as {
					entityCount: number;
					buffer: ArrayBuffer;
				};

				last = sent.buffer;
				return {
					count: sent.entityCount,
					// the buffer has room for every renderable: only `count`
					// used
					slots: [...new Float64Array( sent.buffer )]
						.slice( 0, sent.entityCount * TRANSFORM_STRIDE )
						.filter( ( _, i ) => i % TRANSFORM_STRIDE === 0 ),
				};
			};
			expect( frame( 1 ).count ).toBe( 2 ); // the first: every entity
			const first = last!;
			// nothing moved: a buffer goes all the same (the camera is in it)
			expect( frame( 2 ).count ).toBe( 0 );
			expect( new Float64Array( last! )[0] ).toBe( 1 );
			const one = [
				...harness.runtime.Context.World.Renderables.values(),
			][0]!;
			one.LegacyTransform.Teleport( new FVec3( 3, 4, 5 ) );
			// the renderer gave the first buffer back: it is used again
			// (a buffer too small for every renderable is not)
			expect( frame( 3, [ new ArrayBuffer( 8 ), first ] ) )
				.toEqual( { count: 1, slots: [one.LegacyTransform.Slot] } );
			expect( last ).toBe( first );
			expect( frame( 4 ).count ).toBe( 0 );
			// back again, and more than the pool keeps: the larger ones stay
			const many = Array.from(
				{ length: 10 },
				( _, i ) => new ArrayBuffer( 4096 * ( i + 1 ) ),
			);

			one.LegacyTransform.Teleport( new FVec3( 1, 1, 1 ) );
			frame( 5, many );
			expect( last!.byteLength ).toBe( 4096 * 3 );
		},
	);

	it( "uses the frame's physics clock for applied SDF state", async () => {
		vi.spyOn( performance, "now" ).mockReturnValue( 1000 );
		await harness.BootToScene();
		const sdf = harness.runtime.Context.Sdf;

		sdf.Load( null );
		const sdfEpoch = ( harness.sdf.sent.at( -1 ) as {
			Epoch: number;
		} ).Epoch;
		const body = sdf.AddDynamic( {
			Shape: ESdfShape.Sphere, Position: [ 20, 0, 0 ],
			Flags: ESdfDynamicFlags.Physics,
		} );
		const data = sdf.Dynamic.PackedPhysics();
		const sample = (): SdfAppliedState => ( {
			Epoch: sdfEpoch, Version: 1, Ids: new Uint32Array( [ body.Id ] ),
			Data: data,
		} );
		const step = ( raw: number, state?: SdfAppliedState ): void => {
			harness.physics.Receive( {
				state: EPhysState.Step, epoch: 7, step: raw,
				bodyCount: 0, bodies: new ArrayBuffer( 0 ),
				characterCount: 0, characters: new ArrayBuffer( 0 ),
				overlaps: null, ...state ? { sdfState: state } : {},
			} );
		};
		let frameId = 1;
		const frame = ( at: number ): Float32Array => {
			harness.runtime.Context.Time.RenderStep = at;
			harness.render.Receive( {
				type: ERenderMsg.FrameRequest, frameId: frameId++,
				physicsEpoch: 7,
			} );
			return ( harness.render.sent.at( -1 ) as {
				sdfDynamic: Float32Array;
			} )
				.sdfDynamic;
		};

		data[0] = 1;
		step( 100, sample() );
		for ( const raw of [ 101, 102, 103 ] ) {
			step( raw );
		}
		data[0] = 2;
		step( 104, sample() );
		expect( frame( 0 ) ).toHaveLength( 0 );
		expect( frame( 2.5 )[0] ).toBe( 1 );
		expect( frame( 5 )[0] ).toBe( 2 );
		expect( body.Position[0] ).toBe( 20 );
	} );

	it(
		"converts frame time after loading and rejects stale world clocks",
		async () => {
			// This test controls RenderStep; real frame delays can advance it
			// to the first accepted pose while the full suite is running.
			vi.spyOn( performance, "now" ).mockReturnValue( 1000 );
			await harness.BootToScene();
			const time = harness.runtime.Context.Time;
			let id = 1;
			const frame = ( epoch: number ): Record<string, number> => {
				harness.render.Receive( {
					type: ERenderMsg.FrameRequest, frameId: id++,
					physicsEpoch: epoch,
				} );
				return harness.render.sent.at( -1 ) as Record<string, number>;
			};
			const step = ( raw: number, epoch: number ): void => (
				harness.physics.Receive( {
					state: EPhysState.Step, step: raw, epoch,
					bodyCount: 0, bodies: new ArrayBuffer( 0 ),
					characterCount: 0, characters: new ArrayBuffer( 0 ),
					overlaps: null,
				} )
			);

			expect( frame( 3 ) ).not.toHaveProperty( "physicsRenderStep" );
			step( 99, 3 );
			const offset = 99 - time.PhysicsStepCount;

			expect( frame( 3 ) ).not.toHaveProperty( "physicsRenderStep" );
			time.RenderStep = time.PhysicsStepCount;
			const first = frame( 3 );

			expect( first["physicsEpoch"] ).toBe( 3 );
			expect( first["physicsRenderStep"] )
				.toBe( first["renderStep"]! + offset );
			expect( frame( 4 ) ).not.toHaveProperty( "physicsRenderStep" );
			const before = time.PhysicsStepCount;
			const loading = harness.runtime.Context.Scenes.Load(
				"character-test",
			);

			step( 500, 4 );
			expect( time.PhysicsStepCount ).toBe( before );
			expect( frame( 3 ) ).not.toHaveProperty( "physicsRenderStep" );
			await harness.Pump();
			await loading;
			expect( frame( 3 ) ).not.toHaveProperty( "physicsRenderStep" );
			step( 1000, 4 );
			expect( frame( 4 ) ).not.toHaveProperty( "physicsRenderStep" );
			time.RenderStep = time.PhysicsStepCount;
			const next = frame( 4 );

			expect( next["physicsRenderStep"] )
				.toBe( next["renderStep"]! + 1000 - time.PhysicsStepCount );
			expect( frame( 3 ) ).not.toHaveProperty( "physicsRenderStep" );
		},
	);

	it( "defers physics spawns until scene loading has finished", async () => {
		await harness.BootToScene();
		harness.ClearSent();
		const loading = harness.runtime.Context.Scenes.Load( "coin-hunt" );
		const spawns = () => harness.AllPhysicsCommands().filter(
			( command ) => command.operation === EPhysOpType.SpawnBody,
		);
		let earlySpawns = -1;

		try {
			await vi.waitFor( () => {
				const shaderSync = harness.render.sent.find( ( value ) => {
					const message = value as {
						operation: ERendOpType;
						shaders?: boolean;
					};

					return message.operation === ERendOpType.Sync
						&& message.shaders;
				} );

				if ( !shaderSync ) {
					harness.AckSyncs();
				}
				expect( shaderSync ).toBeDefined();
			}, { interval: 1, timeout: 3000 } );
			expect( harness.runtime.Context.Scenes.IsLoading ).toBe( true );
			earlySpawns = spawns().length;
		} finally {
			await harness.Pump();
			await loading;
		}
		expect( earlySpawns ).toBe( 0 );
		expect( harness.runtime.Context.Scenes.IsLoading ).toBe( false );
		expect( spawns().length ).toBeGreaterThan( 0 );
		const world = harness.runtime.Context.World;
		const player = world.FindByName( "Player" )!;
		const coin = world.FindByTag( "coin" )[0]!;
		const rules = world.FindByName( "Game" )!.GetComponent( GameRules )!;
		harness.Step( [], [], [coin.Id, player.Id, 1] );
		expect( rules.Collected ).toBe( 1 );
		expect( coin.IsDestroyed ).toBe( true );
	} );

	it(
		"confirms a render boundary after pose sync, outside loading",
		async () => {
			await harness.BootToScene();
			const { Physics: physics, World: world, Scenes: scenes, Time: time }
				= harness.runtime.Context;
			const ball = world.FindByName( "Ball" )!;
			const binding = physics.GetRenderBinding( ball.Id )!;
			const observed: number[] = [];
			class Probe extends Component {
				public override OnPhysicsSync(): void {
					observed.push( binding.FirstRawStep );
				}
			}
			world.Spawn( Ent( "Probe", [Comp( Probe )] ) );
			const send = ( raw: number, present: boolean ): void => {
				harness.physics.Receive( {
					state: EPhysState.Step, step: raw, epoch: 3,
					renderVersion: binding.Version, bodyCount: present ? 1 : 0,
					bodies: new Float64Array(
						present
							? [ball.Id, 20, 5, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]
							: [],
					).buffer,
					characterCount: 0, characters: new ArrayBuffer( 0 ),
					overlaps: null,
				} );
			};
			const loading = vi.spyOn( scenes, "IsLoading", "get" )
				.mockReturnValue( true );

			send( 70, true );
			expect( binding.FirstRawStep ).toBe( -1 );
			expect( time.PhysicsStepCount ).toBe( 0 );
			expect( observed ).toEqual( [] );
			loading.mockRestore();
			send( 71, false );
			// Never confirmed ahead of sync.
			expect( observed ).toEqual( [-1] );
			expect( ball.LegacyTransform.Position.X ).toBe( 20 );
			expect( binding ).toMatchObject( { Epoch: 3,
				FirstRawStep: 71, FirstLogicalStep: 1 } );
		},
	);

	it(
		"publishes binding changes in frames, including pose-only and failure "
			+ "transitions",
		async () => {
			vi.spyOn( performance, "now" ).mockReturnValue( 1000 );
			await harness.BootToScene();
			const {
				Physics: physics,
				World: world,
				Time: time,
			} = harness.runtime.Context;
			const ball = world.FindByName( "Ball" )!;
			const body = ball.GetComponent( RigidBody )!;
			const receiver = new PhysicsPoseBindings();
			let frameId = 1;
			let returned: ArrayBuffer[] = [];
			const frame = () => {
				harness.render.Receive(
					{
						type: ERenderMsg.FrameRequest,
						frameId: frameId++,
						physicsEpoch: 3,
						physicsBindingBuffers: returned,
					},
				);
				const message = harness.render.sent.at( -1 ) as Extract<
					FGameLogicToRenderMessage,
					{ operation: ERendOpType.Frame; }
				>;

				returned = [];
				if ( message.physicsBindings ) {
					const packet = message.physicsBindings;

					receiver.Update(
						new Float64Array( packet.buffer ),
						packet.count,
					);
					returned.push( packet.buffer );
				}
				return message;
			};
			const step = ( raw: number, version: number ): void => {
				harness.physics.Receive( {
					state: EPhysState.Step, step: raw, epoch: 3,
					renderVersion: version,
					bodyCount: 1,
					bodies: new Float64Array(
						[ball.Id, 20, 5, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
					).buffer,
					characterCount: 0, characters: new ArrayBuffer( 0 ),
					overlaps: null,
				} );
			};
			const allowed = ( version: number ): boolean => receiver.CanSample(
				ball.LegacyTransform.Slot,
				ball.Id,
				version,
				3,
				time.RenderStep,
				69 + time.RenderStep,
			);
			const firstVersion = physics.GetRenderBinding( ball.Id )!.Version;

			frame();
			expect( allowed( firstVersion ) ).toBe( false );
			step( 70, firstVersion );
			time.RenderStep = time.PhysicsStepCount;
			frame();
			expect( allowed( firstVersion ) ).toBe( true );
			// No unchanged bindings per frame.
			expect( frame() ).not.toHaveProperty( "physicsBindings" );
			ball.LegacyTransform.IsPhysicsDriven = false;
			frame();
			expect( allowed( firstVersion ) ).toBe( false );
			ball.LegacyTransform.IsPhysicsDriven = true;
			frame();
			expect( allowed( firstVersion ) ).toBe( true );

			body.Teleport( new FVec3( 30, 5, 0 ) );
			const nextVersion = physics.GetRenderBinding( ball.Id )!.Version;

			frame();
			expect( allowed( firstVersion ) ).toBe( false );
			expect( allowed( nextVersion ) ).toBe( false );
			step( 71, firstVersion ); // Delayed pre-teleport ordinary Step.
			frame();
			expect( allowed( nextVersion ) ).toBe( false );
			step( 72, nextVersion );
			time.RenderStep = time.PhysicsStepCount;
			frame();
			expect( allowed( nextVersion ) ).toBe( true );
			body.OnDisable();
			frame();
			expect( allowed( nextVersion ) ).toBe( false );
			body.OnEnable();
			const restoredVersion = physics.GetRenderBinding(
				ball.Id,
			)!.Version;

			step( 73, restoredVersion );
			time.RenderStep = time.PhysicsStepCount;
			frame();
			expect( allowed( restoredVersion ) ).toBe( true );
			physics.HandleMessage(
				{ state: EPhysState.Failed, message: "stopped" },
			);
			frame();
			expect( allowed( restoredVersion ) ).toBe( false );
			await physics.ResetLegacyWorld( { gravity: [0, -20, 0] } );
			frame();
			expect( allowed( restoredVersion ) ).toBe( false );
		},
	);

	it(
		"honors an explicit rotation override on the physics position timeline",
		async () => {
			vi.spyOn( performance, "now" ).mockReturnValue( 1000 );
			await harness.BootToScene();
			const { World: world, Time: time } = harness.runtime.Context;
			const transform = world.FindByName( "Ball" )!.LegacyTransform;

			transform.PushPhysicsPose(
				new FVec3( 10, 0, 0 ),
				FQuat.Identity(),
				10,
			);
			transform.PushPhysicsPose(
				new FVec3( 12, 0, 0 ),
				FQuat.Identity(),
				11,
			);
			transform.DrawScriptRotation = true;
			transform.Rotation.CopyFrom(
				FQuat.FromAxisAngle( FVec3.LegacyUp(), 1 ),
			);
			time.PhysicsStepCount = 11;
			time.RenderStep = 10.5;
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: 1 },
			);
			const frame = harness.render.sent.at( -1 ) as {
				entityCount: number; buffer: ArrayBuffer;
				basis: string;
			};
			const values = new Float64Array( frame.buffer );
			const poses = Array.from(
				{ length: frame.entityCount },
				( _, i ) => values.slice(
					i * TRANSFORM_STRIDE,
					( i + 1 ) * TRANSFORM_STRIDE,
				),
			);
			const pose = poses.find( record => record[0] === transform.Slot )!;

			expect( pose[1] ).toBeCloseTo( 11 );
			expect( frame.basis ).toBe( "blender" );
			expect( Array.from( pose.slice( 4 ) ) )
				.toEqual( [0, 0, transform.Rotation.Y, transform.Rotation.W] );
		},
	);

	it( "physics history yields to a script-controlled pose", async () => {
		await harness.BootToScene();
		const world = harness.runtime.Context.World;
		const entity = [ ...world.Renderables.values() ][0]!;
		const transform = entity.LegacyTransform;
		const time = harness.runtime.Context.Time;

		transform.PushPhysicsPose(
			new FVec3( 10, 0, 0 ),
			transform.Rotation,
			10,
		);
		transform.PushPhysicsPose(
			new FVec3( 12, 0, 0 ),
			transform.Rotation,
			11,
		);
		time.PhysicsStepCount = 11;
		time.RenderStep = 10.5;
		const position = ( id: number ): number | undefined => {
			harness.render.Receive(
				{ type: ERenderMsg.FrameRequest, frameId: id },
			);
			const frame = harness.render.sent.at( -1 ) as {
				entityCount: number; buffer: ArrayBuffer; renderStep: number;
			};
			expect( frame.renderStep ).toBe( time.RenderStep );
			const values = new Float64Array( frame.buffer );

			for ( let i = 0; i < frame.entityCount; i++ ) {
				if ( values[i * TRANSFORM_STRIDE] === transform.Slot ) {
					return values[i * TRANSFORM_STRIDE + 1];
				}
			}
			return undefined;
		};

		expect( position( 1 ) )
			.toBeCloseTo( 10 + 2 * ( time.RenderStep - 10 ), 10 );
		transform.IsPhysicsDriven = false;
		transform.Position.X = 30;
		expect( position( 2 ) ).toBe( 30 );
		transform.IsPhysicsDriven = true;
		expect( position( 3 ) )
			.toBeCloseTo( 10 + 2 * ( time.RenderStep - 10 ), 10 );
	} );

	it(
		"switches scenes: wipes both worlds, destroys old entities, builds the "
			+ "new ones, finishes loading",
		async () => {
			await harness.BootToScene();
			harness.ClearSent();

			harness.ui.Receive(
				{ type: EUiMsg.LoadScene, sceneId: "character-test" },
			);
			await harness.Pump();

			expect( harness.runtime.Context.Scenes.CurrentSceneId )
				.toBe( "character-test" );
			expect( harness.runtime.Context.World.FindByName( "Ball" ) )
				.toBeUndefined();
			expect( harness.runtime.Context.World.FindByName( "Player" ) )
				.toBeDefined();

			const operations = harness.render.sent.map(
				( m ) => ( m as { operation: ERendOpType; } ).operation,
			);
			expect( operations ).toContain( ERendOpType.ClearScene );

			const commands = harness.AllPhysicsCommands();
			// The old scene's per-body RemoveBody commands are dropped on
			// purpose (the whole world is rebuilt anyway), so the very first
			// thing physics hears is the reset - nothing from the old scene can
			// reach the new world.
			expect( commands[0]?.operation ).toBe( EPhysOpType.ResetWorld );
			expect( commands[0] )
				.toMatchObject(
					{ settings: { zUp: true, legacyGameCoordinates: true } },
				);
			expect(
				commands.some( ( c ) => c.operation === EPhysOpType.RemoveBody ),
			).toBe( false );
			expect( harness.UiMessages( EUiMsg.LoadFinished ) )
				.toHaveLength( 2 );
		},
	);

	describe( "character test scene", () => {
		beforeEach( async () => {
			await harness.BootToScene();
			harness.ui.Receive(
				{ type: EUiMsg.LoadScene, sceneId: "character-test" },
			);
			await harness.Pump();
			harness.ui.Receive( { type: EUiMsg.SetCapture, enabled: true } );
			harness.ClearSent();
		} );

		const player = (): number => harness.runtime.Context.World.FindByName(
			"Player",
		)!.Id;

		/**
		 * This tick's intent of the player (the physics moves it in its step).
		 */
		const intent = () => {
			const found = harness.AllPhysicsCommands()
				.find( ( c ) => c.operation === EPhysOpType.CharacterIntent );

			if ( found?.operation !== EPhysOpType.CharacterIntent ) {
				throw new Error( "no intent" );
			}
			return found;
		};

		it(
			"hands the player to the physics and turns WASD into its intent "
				+ "(camera-relative)",
			() => {
				// EInputEvtType.KeyDown
				harness.runtime.HandleInput( { kind: 0, code: "KeyW" } );

				harness.Step(
					[{ id: player(), pos: [0, 1.2, 8] }],
					[{ id: player(), onFloor: true }],
				);

				const move = intent();
				expect( move.entityId ).toBe( player() );
				expect( move.wish[2] ).toBeLessThan( 0 ); // forward is -Z
				expect( Math.abs( move.wish[0] ) ).toBeLessThan( 1e-9 );
				expect(
					harness.AllPhysicsCommands().some(
						( c ) => c.operation === EPhysOpType.MoveCharacter,
					),
				).toBe( false );
			},
		);

		it(
			"takes the physics' velocity from the snapshot without sending it "
				+ "back",
			() => {
				harness.runtime.HandleInput( { kind: 0, code: "KeyW" } );
				harness.Step(
					[{ id: player(), pos: [0, 1.2, 8] }],
					[{ id: player(), onFloor: true }],
				);
				harness.ClearSent();

				// The simulation says the character hit a wall and was slowed
				// to a crawl along +X.
				harness.runtime.HandleInput( { kind: 1, code: "KeyW" } );
				harness.Step(
					[{ id: player(), pos: [0, 1.2, 8] }],
					[{ id: player(), onFloor: true, velocity: [0.5, 0, 0] }],
				);

				const mover = harness.runtime.Context.World.FindByName(
					"Player",
				)!.GetComponent( MoverComponent )!;
				expect( mover.Velocity.X ).toBeCloseTo( 0.5 );
				expect( intent().velocity ).toBeUndefined();
				expect( intent().wish ).toEqual( [0, 0, 0] );
			},
		);

		it( "a jump from the ground is in the intent", () => {
			harness.runtime.HandleInput( { kind: 0, code: "Space" } );
			harness.Step(
				[{ id: player(), pos: [0, 1.2, 8] }],
				[{ id: player(), onFloor: true }],
			);
			expect( intent().jump ).toBe( true );
		} );

		it(
			"dispatches trigger overlaps to the zone (toast) and ignores input "
				+ "while not captured",
			() => {
				const pad = harness.runtime.Context.World.FindByName(
					"Trigger Pad",
				)!;
				harness.Step(
					[{ id: player(), pos: [0, 1.2, 8] }],
					[{ id: player(), onFloor: true }],
					[player(), pad.Id, 1],
				);

				const toast = harness.UiMessages( EUiMsg.Toast );
				expect(
					toast.some(
						( t ) => String( t["message"] )
							.includes( "entered Trigger Pad" ),
					),
				).toBe( true );

				harness.ui.Receive(
					{ type: EUiMsg.SetCapture, enabled: false },
				);
				harness.runtime.HandleInput( { kind: 0, code: "KeyW" } );
				harness.ClearSent();
				harness.Step(
					[{ id: player(), pos: [0, 1.2, 8] }],
					[{ id: player(), onFloor: true }],
				);
				expect( intent().wish[2] ).toBe( 0 );
			},
		);
	} );

	describe( "coin hunt sample game", () => {
		const game = (): GameRules => harness.runtime.Context.World.FindByName(
			"Game",
		)!.GetComponent( GameRules )!;
		const coins = () => harness.runtime.Context.World.FindByTag( "coin" );
		const player = (): number => harness.runtime.Context.World.FindByName(
			"Player",
		)!.Id;

		beforeEach( async () => {
			await harness.BootToScene();
			harness.ui.Receive(
				{ type: EUiMsg.LoadScene, sceneId: "coin-hunt" },
			);
			await harness.Pump();
			harness.ui.Receive( { type: EUiMsg.SetCapture, enabled: true } );
			harness.ClearSent();
		} );

		/** The physics worker reports "player started overlapping coin X". */
		const touch = ( coinId: number ): void => harness.Step(
			[{ id: player(), pos: [0, 1.2, 8] }],
			[{ id: player(), onFloor: true }],
			[player(), coinId, 1],
		);

		it( "starts with all coins counted and the clock running", () => {
			expect( coins() ).toHaveLength( 9 );
			expect( game().Total ).toBe( 9 );
			expect( game().Collected ).toBe( 0 );
			expect( game().State ).toBe( ECoinHuntState.Playing );
		} );

		it(
			"collects a coin on touch: counts it, removes the entity and its "
				+ "trigger body",
			() => {
				const coin = coins()[0]!;
				touch( coin.Id );

				expect( game().Collected ).toBe( 1 );
				expect( coin.IsDestroyed ).toBe( true );
				expect( coins() ).toHaveLength( 8 );
				expect(
					harness.AllPhysicsCommands()
						.some(
							( c ) => c.operation === EPhysOpType.RemoveBody
							&& c.entityId === coin.Id,
						),
				).toBe( true );
			},
		);

		it(
			"ignores things that are not the player (a crate or bullet "
				+ "drifting through a coin)",
			() => {
				const world = harness.runtime.Context.World;
				const coin = coins()[0]!;
				// any entity without the "player" tag
				const intruder = world.FindByName( "Floor" )!;
				harness.Step( [], [], [intruder.Id, coin.Id, 1] );

				expect( game().Collected ).toBe( 0 );
				expect( coin.IsDestroyed ).toBe( false );
			},
		);

		it(
			"wins when the last coin is collected, and says so on the HUD and "
				+ "in a toast",
			async () => {
				for ( const coin of coins() ) {
					touch( coin.Id );
				}

				expect( game().State ).toBe( ECoinHuntState.Won );
				expect( game().Collected ).toBe( 9 );
				expect(
					harness.UiMessages( EUiMsg.Toast )
						.some(
							( t ) => String( t["message"] )
								.includes( "All coins collected" ),
						),
				).toBe( true );

				// OnUIUpdate publishes the HUD
				harness.render.Receive(
					{ type: ERenderMsg.FrameRequest, frameId: 1 },
				);
				expect( game().State ).toBe( ECoinHuntState.Won );
			},
		);

		it(
			"loses when the clock runs out, and R rebuilds the whole scene",
			async () => {
			// Not "0.001 s left + wait a bit": a frame's dt comes from the wall
			// clock and can be ~0 in a fast test run.
				game().TimeLeft = 0;
				harness.render.Receive(
					{ type: ERenderMsg.FrameRequest, frameId: 1 },
				);
				expect( game().State ).toBe( ECoinHuntState.Lost );

				const oldGame = game();
				harness.runtime.HandleInput( { kind: 0, code: "KeyR" } );
				harness.render.Receive(
					{ type: ERenderMsg.FrameRequest, frameId: 3 },
				);
				await harness.Pump();

				expect( game() ).not.toBe( oldGame );
				expect( game().State ).toBe( ECoinHuntState.Playing );
				expect( game().Collected ).toBe( 0 );
				expect( coins() ).toHaveLength( 9 );
			},
		);

		it(
			"respawns the player (and clears momentum) when they fall off the "
				+ "arena",
			() => {
				const playerEntity = harness.runtime.Context.World.FindByName(
					"Player",
				)!;
				harness.Step(
					[{ id: playerEntity.Id, pos: [3, -20, 3] }],
					[
						{
							id: playerEntity.Id,
							onFloor: false,
							velocity: [0, -40, 0],
						},
					],
				);

				const mover = playerEntity.GetComponent( MoverComponent )!;
				expect(
					harness.AllPhysicsCommands()
						.some(
							( c ) => c.operation === EPhysOpType.SetPose
							&& c.entityId === playerEntity.Id,
						),
				).toBe( true );
				expect( playerEntity.LegacyTransform.Position.Y )
					.toBeCloseTo( 1.2 );
				// The physics carries on from zero velocity, not from the -40
				// m/s fall (the teleport cleared it, and the intent says so).
				const move = harness.AllPhysicsCommands()
					.find(
						( c ) => c.operation === EPhysOpType.CharacterIntent,
					);

				if ( move?.operation !== EPhysOpType.CharacterIntent ) {
					throw new Error( "no intent" );
				}
				expect( move.velocity ).toEqual( [0, 0, 0] );
				expect( mover.IsOnFloor ).toBe( false );
				void Coin;
			},
		);
	} );
} );

it( "keeps legacy runtime lifecycle exports on the same constructors", () => {
	expect( GameFramePauseModule.GameFramePause )
		.toBe( GameFramePauseModule.CSGameFramePause );
	expect( GameFrameLoopModule.GameFrameLoop )
		.toBe( GameFrameLoopModule.CSGameFrameLoop );
	expect( GamePhysicsStepsModule.GamePhysicsSteps )
		.toBe( GamePhysicsStepsModule.CSGamePhysicsSteps );
	expect( GameRenderFramesModule.GameRenderFrames )
		.toBe( GameRenderFramesModule.CSGameRenderFrames );
	expect( GameStartupModule.GameStartup )
		.toBe( GameStartupModule.CSGameStartup );
} );

it( "keeps the runtime and worker legacy constructors", () => {
	expect( RuntimeApi.GameLogicRuntime ).toBe( RuntimeApi.CSGameLogicRuntime );
	expect( WorkersApi.GameWorkers ).toBe( WorkersApi.CSGameWorkers );
} );
