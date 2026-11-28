// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Answer, SentCommands } from "./SentCommands";
import { describe, expect, it, vi } from "vitest";

import { FQuat } from "../Source/Engine/Math/Quat";
import { FVec3 } from "../Source/Engine/Math/Vec3";
import { CSAudioService } from "../Source/Engine/Services/AudioService";
import { CSInputService } from "../Source/Engine/Services/InputService";
import { CSPhysicsService } from "../Source/Engine/Services/PhysicsService";
import { CSRenderService } from "../Source/Engine/Services/RenderService";
import { CSUiService } from "../Source/Engine/Services/UiService";
import * as AudioApi from "../Source/Engine/Services/AudioService";
import * as UiApi from "../Source/Engine/Services/UiService";
import * as CheatsApi from "../Source/Engine/Services/CheatsService";
import * as InputApi from "../Source/Engine/Services/InputService";
import * as SdfApi from "../Source/Engine/Services/SdfService";
import * as RenderApi from "../Source/Engine/Services/RenderService";
import {
	EInputEvtType,
	EPhysBodyType,
	EPhysObjectKind,
	EPhysOpType,
	EPhysQueryType,
	EPhysShape,
	EPhysState,
	ERendMesh,
	ERendOpType,
	ESoundAction,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import type {
	FPhysicsCommand,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";
import type {
	FGameLogicToRenderMessage,
} from "../Source/Workers/Protocol/RenderGameLogicProtocol";
import {
	BODY_STRIDE,
	CHARACTER_STRIDE,
} from "../Source/Workers/Protocol/TransformProtocol";

class FakePort {
	public readonly sent: unknown[] = [];

	public readonly transfers: unknown[][] = [];

	public postMessage( message: unknown, transfer: unknown[] = [] ): void {
		this.sent.push( message ); this.transfers.push( transfer );
	}
}
const asPort = ( port: FakePort ): MessagePort => (
	port as unknown as MessagePort
);

describe( "InputService", () => {
	const key = ( service: CSInputService, code: string, down = true ): void => (
		service.Handle(
			down
				? { kind: EInputEvtType.KeyDown, code }
				: { kind: EInputEvtType.KeyUp, code },
		)
	);

	it( "keeps held input when frame pause state is unchanged", () => {
		const input = new CSInputService();
		input.CapturePlayerInput = true;
		key( input, "KeyW" );
		input.SetFramePaused( false );
		expect( input.IsKeyDown( "KeyW" ) ).toBe( true );
		input.SetFramePaused( true );
		input.SetFramePaused( false );
		expect( input.IsKeyDown( "KeyW" ) ).toBe( false );
		expect( input.CapturePlayerInput ).toBe( true );
	} );

	it(
		"reports nothing while input is not captured, and ignores events",
		() => {
			const input = new CSInputService();
			expect( input.CapturePlayerInput ).toBe( false );
			key( input, "KeyW" );
			input.Handle( { kind: EInputEvtType.PointerDown, button: 0 } );
			input.Handle( { kind: EInputEvtType.PointerMove, dx: 5, dy: 5 } );

			input.CapturePlayerInput = true;
			expect( input.IsKeyDown( "KeyW" ) ).toBe( false );
			expect( input.IsKeyDown( "Mouse0" ) ).toBe( false );
			expect( input.ConsumeLookDelta() ).toEqual( [0, 0] );
		},
	);

	it(
		"tracks keys and mouse buttons, and the two 'just pressed' clocks",
		() => {
			const input = new CSInputService();
			input.CapturePlayerInput = true;

			key( input, "Space" );
			key( input, "Space" ); // key repeat while held is not a new press
			input.Handle( { kind: EInputEvtType.PointerDown, button: 0 } );
			expect( input.IsKeyDown( "Space" ) ).toBe( true );
			expect( input.IsKeyDown( "Mouse0" ) ).toBe( true );
			expect( input.JustPressed( "Space" ) ).toBe( true );
			expect( input.JustPressedPhysics( "Space" ) ).toBe( true );

			input.EndFrame();
			expect( input.JustPressed( "Space" ) ).toBe( false );
			// physics has not seen it yet
			expect( input.JustPressedPhysics( "Space" ) ).toBe( true );
			input.EndPhysicsStep();
			expect( input.JustPressedPhysics( "Space" ) ).toBe( false );
			expect( input.IsKeyDown( "Space" ) ).toBe( true ); // still held

			key( input, "Space", false );
			input.Handle( { kind: EInputEvtType.PointerUp, button: 0 } );
			expect( input.IsKeyDown( "Space" ) ).toBe( false );
			expect( input.IsKeyDown( "Mouse0" ) ).toBe( false );
		},
	);

	it( "accumulates mouse look and hands it out once", () => {
		const input = new CSInputService();
		input.CapturePlayerInput = true;
		input.Handle( { kind: EInputEvtType.PointerMove, dx: 3, dy: -1 } );
		input.Handle( { kind: EInputEvtType.PointerMove, dx: 2, dy: -2 } );
		expect( input.ConsumeLookDelta() ).toEqual( [5, -3] );
		expect( input.ConsumeLookDelta() ).toEqual( [0, 0] );
	} );

	it(
		"builds the WASD / arrows vector (forward is negative y) and clamps "
			+ "diagonals",
		async () => {
			const { TestProjectInput } = await import( "./InputFixture" );
			const input = new CSInputService();
			input.System.Install( TestProjectInput );
			expect( input.GetInputVector() ).toEqual( [0, 0] ); // not captured
			input.CapturePlayerInput = true;
			expect( input.GetInputVector() ).toEqual( [0, 0] );

			key( input, "KeyW" );
			expect( input.GetInputVector() ).toEqual( [0, -1] );
			key( input, "KeyW", false );
			key( input, "ArrowDown" );
			expect( input.GetInputVector() ).toEqual( [0, 1] );
			key( input, "ArrowDown", false );
			key( input, "KeyA" );
			expect( input.GetInputVector() ).toEqual( [-1, 0] );
			key( input, "KeyA", false );
			key( input, "ArrowRight" );
			expect( input.GetInputVector() ).toEqual( [1, 0] );
			key( input, "ArrowRight", false );
			key( input, "ArrowUp" );
			key( input, "ArrowLeft" );
			const [x, y] = input.GetInputVector();
			expect( Math.hypot( x, y ) ).toBeCloseTo( 1 );
			expect( x ).toBeLessThan( 0 );
			expect( y ).toBeLessThan( 0 );
			key( input, "KeyD" );
			key( input, "KeyS" ); // opposite keys cancel
			key( input, "ArrowLeft", false );
			key( input, "ArrowUp", false );
			expect( input.GetInputVector() )
				.toEqual( [1, 1].map( ( v ) => v / Math.SQRT2 ) );
		},
	);

	it(
		"releasing capture, or a ReleaseAll event, drops everything that was "
			+ "held",
		() => {
			const input = new CSInputService();
			input.CapturePlayerInput = true;
			key( input, "KeyW" );
			input.Handle( { kind: EInputEvtType.PointerMove, dx: 4, dy: 4 } );
			input.CapturePlayerInput = true; // no change: nothing is reset
			expect( input.IsKeyDown( "KeyW" ) ).toBe( true );

			input.CapturePlayerInput = false;
			input.CapturePlayerInput = true;
			expect( input.IsKeyDown( "KeyW" ) ).toBe( false );
			expect( input.ConsumeLookDelta() ).toEqual( [0, 0] );

			key( input, "KeyW" );
			input.Handle( { kind: EInputEvtType.ReleaseAll } );
			expect( input.IsKeyDown( "KeyW" ) ).toBe( false );
			expect( input.JustPressed( "KeyW" ) ).toBe( false );
		},
	);
} );

describe( "UiService", () => {
	it(
		"forwards scene lists, load progress/results and toasts as messages",
		() => {
			const port = new FakePort();
			const ui = new CSUiService( asPort( port ) );
			ui.PublishScenes( [{ id: "a", name: "A", description: "d" }] );
			ui.LoadProgress( "a", "working", 0.5 );
			ui.LoadFinished( "a" );
			ui.LoadFailed( "a", "boom" );
			ui.Toast( "hello" );
			expect( port.sent ).toEqual( [
				{
					type: EUiMsg.Scenes,
					scenes: [{ id: "a", name: "A", description: "d" }],
				},
				{
					type: EUiMsg.LoadProgress,
					sceneId: "a",
					label: "working",
					fraction: 0.5,
				},
				{ type: EUiMsg.LoadFinished, sceneId: "a", cursor: "locked" },
				{ type: EUiMsg.LoadFailed, sceneId: "a", message: "boom" },
				{ type: EUiMsg.Toast, message: "hello" },
			] );
		},
	);

	it( "coalesces HUD changes and sends them at most every 100 ms", () => {
		const port = new FakePort();
		const ui = new CSUiService( asPort( port ) );

		ui.Flush( 1000 );
		expect( port.sent ).toEqual( [] ); // nothing changed

		ui.SetHud( "a", "one" );
		ui.SetHud( "a", "one" ); // same text: not a change
		ui.SetHud( "b", "two" );
		ui.Flush( 1000 );
		expect( port.sent )
			.toEqual( [{ type: EUiMsg.Hud, lines: ["one", "two"] }] );

		ui.SetHud( "a", "uno" );
		ui.Flush( 1050 ); // too soon
		expect( port.sent ).toHaveLength( 1 );
		ui.Flush( 1100 );
		expect( port.sent[1] )
			.toEqual( { type: EUiMsg.Hud, lines: ["uno", "two"] } );

		ui.SetHud( "a", null );
		// removing something absent changes nothing
		ui.SetHud( "missing", null );
		ui.Flush( 1300 );
		expect( port.sent[2] ).toEqual( { type: EUiMsg.Hud, lines: ["two"] } );
	} );

	it( "bars: clamps, replaces, removes, and only sends what changed", () => {
		const port = new FakePort();
		const ui = new CSUiService( asPort( port ) );

		ui.SetBar( "hp", "HP", 2 );
		ui.SetBar( "mp", "MP", -1 );
		ui.Flush( 1000 );
		expect( port.sent )
			.toEqual(
				[
					{
						type: EUiMsg.Bars,
						bars: [
							{ id: "hp", label: "HP", value: 1 },
							{ id: "mp", label: "MP", value: 0 },
						],
					},
				],
			);

		ui.SetBar( "hp", "HP", 1 ); // same value: no change
		ui.Flush( 1200 );
		expect( port.sent ).toHaveLength( 1 );

		ui.SetBar( "hp", "HP!", 1 ); // new label
		ui.SetBar( "mp", "MP", 0.5 );
		ui.SetBar( "mp", "", null );
		ui.SetBar( "nothing", "", null );
		ui.Flush( 1400 );
		expect( port.sent[1] )
			.toEqual(
				{
					type: EUiMsg.Bars,
					bars: [{ id: "hp", label: "HP!", value: 1 }],
				},
			);
	} );

	it(
		"ClearHud empties lines and bars (and does not announce an already "
			+ "empty HUD)",
		() => {
			const port = new FakePort();
			const ui = new CSUiService( asPort( port ) );
			ui.ClearHud();
			ui.Flush( 1000 );
			expect( port.sent ).toEqual( [] );

			ui.SetHud( "a", "x" );
			ui.SetBar( "b", "B", 0.5 );
			ui.Flush( 1000 );
			port.sent.length = 0;

			ui.ClearHud();
			ui.Flush( 1200 );
			expect( port.sent )
				.toEqual(
					[
						{ type: EUiMsg.Hud, lines: [] },
						{ type: EUiMsg.Bars, bars: [] },
					],
				);
		},
	);
} );

describe( "AudioService", () => {
	it(
		"asks the audio worker to play a sound, with or without a position",
		() => {
			const port = new FakePort();
			const audio = new CSAudioService( asPort( port ) );
			audio.PlaySound( "coin" );
			audio.PlaySound( "coin", new FVec3( 1, 2, 3 ) );
			expect( port.sent ).toEqual( [
				{ action: ESoundAction.PlaySound, soundId: "coin" },
				{
					action: ESoundAction.PlaySound,
					soundId: "coin",
					// Blender (1, 2, 3) is legacy (1, 3, -2) on the panner.
					position: [1, 3, -2],
				},
			] );
		},
	);
} );

describe( "RenderService", () => {
	it( "forwards baked lighting and shader sync", async () => {
		const port = new FakePort();
		const render = new CSRenderService(
			asPort( port ), "https://example.test/game/",
		);
		const hash = "1".repeat( 64 );
		const probeLighting = {
			manifestUrl: "Content/hall.cselight",
			expected: {
				solver: "raster", quality: "Preview" as const,
				hashes: {
					geometry: hash, materials: hash, lights: hash,
					uv: hash, settings: hash,
				},
			},
		};
		const mesh = {
			shape: ERendMesh.Triangles as const,
			vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
		};
		const lightmap = { ...probeLighting, path: "surface.ktx2" };
		const pose = [0, 0, 0, 0, 0, 0, 1] as
			Parameters<CSRenderService["Spawn"]>[2];
		render.Spawn( 1, { ...mesh, lightmap }, pose, undefined, 0 );
		render.Spawn( 2, mesh, [0, 0, 0, 0, 0, 0, 1] );
		render.SetEnvironment( [0.1, 0.2, 0.3], probeLighting );
		expect( port.sent[0] ).toMatchObject( {
			slot: 0,
			mesh: { lightmap: {
				...lightmap,
				manifestUrl: "https://example.test/game/Content/hall.cselight",
			} },
		} );
		expect( port.sent[1] ).not.toHaveProperty( "mesh.lightmap" );
		expect( port.sent[2] ).toEqual( {
			operation: ERendOpType.SetEnvironment,
			clearColor: [0.1, 0.2, 0.3], probeLighting,
		} );
		expect( lightmap.manifestUrl ).toBe( "Content/hall.cselight" );
		render.SpawnLegacy( 3, { ...mesh, lightmap }, pose, [1, 0, 0], 2 );
		expect( port.sent[3] ).toMatchObject( { slot: 2, color: [1, 0, 0] } );
		const ready = render.Sync( true );
		expect( port.sent[4] ).toMatchObject( {
			operation: ERendOpType.Sync, token: 1, shaders: true,
		} );
		render.AcknowledgeSync( 1 );
		await ready;
	} );

	it( "resolves model roots against the game page", () => {
		const messages: FGameLogicToRenderMessage[] = [];
		const port = {
			postMessage: ( message: FGameLogicToRenderMessage ) => {
				messages.push( message );
			},
		};
		const render = new CSRenderService(
			port as unknown as MessagePort, "https://example.test/game/",
		);
		const mesh = {
			shape: ERendMesh.Gltf as const,
			rootUrl: "Content/Models/", sceneFilename: "model.gltf",
		};
		const pose: [number, number, number, number, number, number, number] =
			[0, 0, 0, 0, 0, 0, 1];
		render.Spawn( 1, mesh, pose );
		render.SpawnLegacy( 2, mesh, pose );
		for ( const message of messages ) {
			expect( message ).toMatchObject( { mesh: {
				rootUrl: "https://example.test/game/Content/Models/",
				sceneFilename: "model.gltf",
			} } );
		}
		expect( mesh.rootUrl ).toBe( "Content/Models/" );
	} );

	for ( const copied of [false, true] ) {
		it(
			"batches binding changes with frames and recycles buffers "
				+ `(copied=${ copied })`,
			() => {
				type Frame = Extract<
					FGameLogicToRenderMessage,
					{ operation: ERendOpType.Frame; }
				>;
				const frames: Frame[] = [];
				const originals: ArrayBuffer[] = [];
				const port = {
					postMessage(
						message: FGameLogicToRenderMessage,
						transfer: ArrayBuffer[] = [],
					): void {
						if ( message.operation === ERendOpType.Frame ) {
							if ( message.physicsBindings ) {
								originals.push(
									message.physicsBindings.buffer,
								);
							}
							frames.push(
								structuredClone(
									message,
									{ transfer: copied ? [] : transfer },
								),
							);
						}
					},
				};
				const render = new CSRenderService(
					port as unknown as MessagePort,
				);
				const binding = {
					Slot: 0,
					Version: 7,
					Epoch: 3,
					FirstRawStep: 70,
					FirstLogicalStep: 2,
				};

				render.QueuePhysicsBinding( 42, binding, true );
				binding.Version = 8;
				binding.Epoch = 0;
				render.QueuePhysicsBinding( 42, binding, false );
				expect( frames ).toHaveLength( 0 );
				render.PostFrame( 1, 0, new ArrayBuffer( 0 ), null );
				const packet = frames[0]!.physicsBindings!;

				expect( packet.count ).toBe( 2 );
				expect(
					[...new Float64Array( packet.buffer ).subarray( 0, 14 )],
				)
					.toEqual( [0, 42, 7, 3, 70, 2, 1, 0, 42, 8, 0, 70, 2, 0] );
				expect( originals[0]!.byteLength === 0 ).toBe( !copied );
				const returned = structuredClone(
					packet.buffer,
					{ transfer: copied ? [] : [packet.buffer] },
				);
				render.ReturnPhysicsBindingBuffers( [returned] );
				render.QueuePhysicsBinding( 42, binding, true );
				render.PostFrame( 2, 0, new ArrayBuffer( 0 ), null );
				expect( originals[1] ).toBe( returned );
				expect( frames[1]!.physicsBindings!.count ).toBe( 1 );
				render.PostFrame( 3, 0, new ArrayBuffer( 0 ), null );
				expect( frames[2] ).not.toHaveProperty( "physicsBindings" );
			},
		);
	}

	it(
		"grows binding batches and clears unsent changes with the scene",
		() => {
			const port = new FakePort();
			const render = new CSRenderService( asPort( port ) );
			const binding = {
				Slot: 0,
				Version: 7,
				Epoch: 3,
				FirstRawStep: 70,
				FirstLogicalStep: 2,
			};

			for ( let i = 0; i < 100; i++ ) {
				render.QueuePhysicsBinding( i, binding, true );
			}
			render.PostFrame( 1, 0, new ArrayBuffer( 0 ), null );
			const packet = ( port.sent[0] as Extract<
				FGameLogicToRenderMessage,
				{ operation: ERendOpType.Frame; }
			> ).physicsBindings!;

			expect( packet.count ).toBe( 100 );
			expect( new Float64Array( packet.buffer )[99 * 7 + 1] ).toBe( 99 );
			render.QueuePhysicsBinding( 42, binding, false );
			render.ClearScene();
			render.PostFrame( 2, 0, new ArrayBuffer( 0 ), null );
			expect( port.sent[2] ).not.toHaveProperty( "physicsBindings" );
		},
	);

	it(
		"posts spawn/remove/visibility/colour/environment/clear messages",
		() => {
			const port = new FakePort();
			const render = new CSRenderService( asPort( port ) );
			const transform: [
				number,
				number,
				number,
				number,
				number,
				number,
				number,
			] = [0, 0, 0, 0, 0, 0, 1];
			render.Spawn(
				1,
				{ shape: ERendMesh.Sphere, diameter: 1 },
				transform,
			);
			render.Spawn(
				2,
				{ shape: ERendMesh.Sphere, diameter: 1 },
				transform,
				[1, 0, 0],
			);
			render.Remove( 1 );
			render.SetVisible( 2, false );
			render.SetColor( 2, [0, 1, 0] );
			render.SetEnvironment( [0.1, 0.2, 0.3] );
			render.ClearScene();

			expect( port.sent ).toEqual( [
				{
					operation: ERendOpType.SpawnEntity,
					entityId: 1,
					mesh: { shape: ERendMesh.Sphere, diameter: 1 },
					transform,
					basis: "blender",
				},
				{
					operation: ERendOpType.SpawnEntity,
					entityId: 2,
					mesh: { shape: ERendMesh.Sphere, diameter: 1 },
					transform,
					basis: "blender",
					color: [1, 0, 0],
				},
				{ operation: ERendOpType.RemoveEntity, entityId: 1 },
				{
					operation: ERendOpType.SetVisible,
					entityId: 2,
					visible: false,
				},
				{
					operation: ERendOpType.SetColor,
					entityId: 2,
					color: [0, 1, 0],
				},
				{
					operation: ERendOpType.SetEnvironment,
					clearColor: [0.1, 0.2, 0.3],
				},
				{ operation: ERendOpType.ClearScene },
			] );
		},
	);

	it(
		"Sync resolves on acknowledgement; PostFrame transfers the buffer",
		async () => {
			const port = new FakePort();
			const render = new CSRenderService( asPort( port ) );
			const sync = render.Sync();
			expect( port.sent[0] )
				.toEqual( { operation: ERendOpType.Sync, token: 1 } );
			render.AcknowledgeSync( 1 );
			await sync;

			// two poses, then the camera (written into the buffer)
			const buffer = new ArrayBuffer( ( 2 * 8 + 9 ) * 8 );
			render.PostFrame(
				7, 2, buffer, { transform: [1, 2, 3, 0, 0, 0, 1], fov: 0.9 },
				null, 12.5,
			);
			expect( port.sent[1] )
				.toEqual(
					{
						operation: ERendOpType.Frame,
						frameId: 7,
						renderStep: 12.5,
						entityCount: 2,
						buffer,
						sdfDynamic: null,
					},
				);
			expect( [...new Float64Array( buffer, 16 * 8 )] )
				.toEqual( [1, 1, 2, 3, 0, 0, 0, 1, 0.9] );
			expect( port.transfers[1] ).toEqual( [buffer] );
			// no camera: said so
			render.PostFrame( 9, 2, buffer, null );
			expect( port.sent[2] ).toMatchObject( { renderStep: 0 } );
			expect( new Float64Array( buffer )[16] ).toBe( 0 );

			// the SDF world's dynamic edits, when they changed, go along
			const dynamic = new Float32Array( 16 );
			render.PostFrame( 8, 0, new ArrayBuffer( 0 ), null, dynamic );
			expect( port.sent[3] ).toMatchObject( { sdfDynamic: dynamic } );
			expect( port.transfers[3] ).toEqual( [dynamic.buffer] );
			expect( render.MainCamera ).toBeNull();
			render.PostFrame(
				10,
				0,
				new ArrayBuffer( 0 ),
				null,
				null,
				2.5,
				4,
				99.5,
			);
			expect( port.sent.at( -1 ) ).toMatchObject( {
				renderStep: 2.5, physicsEpoch: 4, physicsRenderStep: 99.5,
			} );
			render.PostFrame( 11, 0, new ArrayBuffer( 0 ), null, null, 3, 4 );
			expect( port.sent.at( -1 ) ).not.toHaveProperty( "physicsEpoch" );
		},
	);

	it( "marks loading replies separately from ordinary empty frames", () => {
		const port = new FakePort();
		const render = new CSRenderService( asPort( port ) );

		render.PostFrame(
			1, 0, new ArrayBuffer( 0 ), null, null, 0,
			undefined, undefined, true,
		);
		expect( port.sent.at( -1 ) ).toMatchObject( {
			frameId: 1, loading: true, entityCount: 0,
		} );
		render.PostFrame( 2, 0, new ArrayBuffer( 0 ), null );
		expect( port.sent.at( -1 ) ).toMatchObject( { frameId: 2 } );
		expect( port.sent.at( -1 ) ).not.toHaveProperty( "loading" );
	} );
} );

describe( "PhysicsService", () => {
	const transform: [
		number,
		number,
		number,
		number,
		number,
		number,
		number,
	] = [1, 2, 3, 0, 0, 0, 1];
	const box = {
		shape: EPhysShape.Box as const,
		size: [1, 1, 1] as [number, number, number],
	};
	const create = () => {
		const port = new FakePort();
		const service = new CSPhysicsService( asPort( port ) );
		const commands = (): FPhysicsCommand[] => port.sent.flatMap(
			SentCommands,
		);

		return { port, service, commands };
	};

	it( "keeps gravity coordinate views across world resets", async () => {
		const { service } = create();
		const native = service.Gravity;
		const legacy = service.LegacyGravity;

		expect( native.ToTuple() ).toEqual( [0, 0, -20] );
		expect( legacy.ToTuple() ).toEqual( [0, -20, 0] );
		// Failed transport still replaces the world state without a sync wait.
		service.HandleMessage( {
			state: EPhysState.Failed, message: "offline",
		} );
		await service.ResetLegacyWorld( { gravity: [1, 2, 3] } );
		expect( service.Gravity ).toBe( native );
		expect( service.LegacyGravity ).toBe( legacy );
		expect( native.ToTuple() ).toEqual( [1, -3, 2] );
		expect( legacy.ToTuple() ).toEqual( [1, 2, 3] );
		native.Set( -4, -5, -6 );
		expect( legacy.ToTuple() ).toEqual( [-4, -6, 5] );
		legacy.Set( 7, 8, 9 );
		expect( native.ToTuple() ).toEqual( [7, -9, 8] );
		await service.ResetLegacyWorld( { gravity: [0, 0, 0] } );
		expect( native.ToTuple() ).toEqual( [0, 0, 0] );
		expect( legacy.ToTuple() ).toEqual( [0, 0, 0] );
	} );

	it(
		"an old removal preserves the current interpolation binding of a slot",
		() => {
			const { service } = create();
			const changed = vi.fn();

			service.OnRenderBinding = changed;
			for ( const entityId of [9, 10] ) {
				service.SpawnLegacyBody(
					{
						entityId,
						bodyType: EPhysBodyType.Dynamic,
						shape: box,
						transform,
						layer: 1,
						mask: -1,
						renderSlot: 0,
					},
				);
			}
			service.RemoveBody( 9 );
			changed.mockClear();
			service.NotifyRenderInterpolation( 0 );
			expect( changed )
				.toHaveBeenCalledWith(
					10,
					service.GetRenderBinding( 10 ),
					true,
				);
			service.RemoveBody( 10 );
			changed.mockClear();
			service.NotifyRenderInterpolation( 0 );
			expect( changed ).not.toHaveBeenCalled();
		},
	);

	it(
		"physics in another process (the desktop's native one): snapshot "
			+ "buffers stay here, nothing is transferred",
		() => {
			const port = new FakePort();
			const transfers: unknown[] = [];
			const service = new CSPhysicsService( asPort( {
				...port,
				postMessage: ( message: unknown, transfer: unknown[] ) => {
					port.sent.push( message );
					transfers.push( transfer );
				},
			} as unknown as FakePort ), true );

			service.HandleMessage( {
				state: EPhysState.Step, step: 1, bodyCount: 0,
				bodies: new ArrayBuffer( 8 ), characterCount: 0,
				characters: new ArrayBuffer( 8 ), overlaps: null,
			} );
			service.SetAwake( 1, true );
			service.Flush();
			expect( port.sent ).toEqual( [ {
				commands: new Float64Array( [ EPhysOpType.SetAwake, 1, 1 ] ),
				length: 3,
				objects: null,
				recycle: false,
			} ] );
			expect( transfers ).toEqual( [ [] ] );
		},
	);

	it(
		"batches commands: nothing is sent before Flush, one message per "
			+ "flush, nothing for an empty queue",
		() => {
			const { port, service } = create();
			service.Flush();
			expect( port.sent ).toEqual( [] );

			service.SetAwake( 1, true );
			service.SetAwake( 1, false );
			expect( port.sent ).toEqual( [] );
			service.Flush();
			expect( port.sent ).toHaveLength( 1 );
			expect( SentCommands( port.sent[0] ) ).toHaveLength( 2 );
		},
	);

	it(
		"versions bound dynamic poses across teleport, respawn, removal and "
			+ "reset",
		async () => {
			const { service, commands } = create();
			const args = {
				entityId: 9, bodyType: EPhysBodyType.Dynamic, shape: box,
				transform, layer: 1, mask: -1, renderSlot: 0,
			};

			service.SpawnLegacyBody( args );
			expect( service.GetRenderBinding( 9 ) )
				.toMatchObject( { Slot: 0, Version: 1, Epoch: 0,
					FirstRawStep: -1, FirstLogicalStep: -1 } );
			service.SetLegacyPose( 9, transform );
			expect( service.GetRenderBinding( 9 )!.Version ).toBe( 2 );
			service.SpawnLegacyBody( args );
			expect( service.GetRenderBinding( 9 )!.Version ).toBe( 3 );
			service.RemoveBody( 9 );
			expect( service.GetRenderBinding( 9 ) ).toBeUndefined();
			service.SetLegacyPose( 9, transform );
			service.SpawnLegacyBody( { ...args, entityId: 10, renderSlot: -1 } );
			service.SpawnLegacyBody(
				{ ...args, entityId: 11, bodyType: EPhysBodyType.Kinematic },
			);
			expect( service.GetRenderBinding( 10 ) ).toBeUndefined();
			expect( service.GetRenderBinding( 11 ) ).toBeUndefined();
			service.Flush();
			expect( commands().slice( 0, 5 ) ).toMatchObject( [
				{
					operation: EPhysOpType.SpawnBody,
					renderSlot: 0,
					renderVersion: 1,
				},
				{ operation: EPhysOpType.SetPose },
				{
					operation: EPhysOpType.BindRenderPose,
					renderSlot: 0,
					renderVersion: 2,
				},
				{ operation: EPhysOpType.SpawnBody, renderVersion: 3 },
				{ operation: EPhysOpType.RemoveBody },
			] );
			service.SpawnLegacyBody( args );
			service.Failed = true;
			await service.ResetLegacyWorld( { gravity: [0, -20, 0] } );
			expect( service.GetRenderBinding( 9 ) ).toBeUndefined();
			service.SpawnLegacyBody( args );
			expect( service.GetRenderBinding( 9 )!.Version ).toBe( 5 );
		},
	);

	for ( const remote of [false, true] ) {
		it(
			"confirms render versions only after matching poses and accepted "
				+ `logic steps (remote=${ remote })`,
			() => {
				const service = new CSPhysicsService(
					asPort( new FakePort() ),
					remote,
				);
				const spawn = (): void => service.SpawnLegacyBody( {
					entityId: 9, bodyType: EPhysBodyType.Dynamic, shape: box,
					transform, layer: 1, mask: -1, renderSlot: 0,
				} );
				const step = (
					raw: number, version?: number, epoch = 1, present = true,
				): void => service.HandleMessage( {
					state: EPhysState.Step, step: raw, epoch,
					...( version === undefined
						? {}
						: { renderVersion: version } ),
					bodyCount: present ? 1 : 0,
					bodies: new Float64Array(
						present
							? [9, raw, 2, 3, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0] : [],
					).buffer,
					characterCount: 0, characters: new ArrayBuffer( 0 ),
					overlaps: null,
				} );

				spawn();
				const binding = service.GetRenderBinding( 9 )!;

				service.ConfirmRenderStep( 1 ); // No physics snapshot yet.
				step( 10 ); // Legacy peer: no version watermark.
				service.ConfirmRenderStep( 1 );
				step( 11, 1, 0 ); // No usable world generation.
				service.ConfirmRenderStep( 1 );
				step( 12, 0 ); // Spawn is still in flight.
				service.ConfirmRenderStep( 1 );
				// Processed command, but no matching pose.
				step( 13, 1, 1, false );
				service.ConfirmRenderStep( 1 );
				expect( binding.FirstRawStep ).toBe( -1 );

				step( 14, 1 ); // A pose during loading, no accepted logic step.
				expect( binding.FirstRawStep ).toBe( -1 );
				// A stale marker cannot confirm cached data.
				step( 14, 0, 1, false );
				service.ConfirmRenderStep( 6 );
				expect( binding.FirstRawStep ).toBe( -1 );
				step( 15, 1, 1, false ); // Sleeping: sync uses the cached pose.
				service.ConfirmRenderStep( 7 );
				expect( binding ).toMatchObject( { Epoch: 1,
					FirstRawStep: 15, FirstLogicalStep: 7 } );
				expect( service.GetLegacyBodyState( 9 )!.Position.X ).toBe( 14 );
				step( 16, 1 );
				service.ConfirmRenderStep( 8 );
				expect( binding.FirstRawStep ).toBe( 15 );

				service.SetLegacyPose( 9, transform );
				expect( binding ).toMatchObject( { Version: 2, Epoch: 0,
					FirstRawStep: -1, FirstLogicalStep: -1 } );
				step( 17, 1 ); // Old ordinary Step racing the teleport command.
				service.ConfirmRenderStep( 9 );
				// A watermark cannot relabel that old pose.
				step( 18, 2, 1, false );
				service.ConfirmRenderStep( 10 );
				expect( binding.FirstRawStep ).toBe( -1 );
				// A later global version also confirms version 2.
				step( 19, 3 );
				service.Failed = true;
				service.ConfirmRenderStep( 11 );
				expect( binding.FirstRawStep ).toBe( -1 );
				service.Failed = false;
				service.ConfirmRenderStep( 11 );
				expect( binding ).toMatchObject( { Epoch: 1,
					FirstRawStep: 19, FirstLogicalStep: 11 } );

				service.SetLegacyPose( 9, transform );
				step( 20, 3 );
				// Cached pose belongs to another world.
				step( 21, 3, 2, false );
				service.ConfirmRenderStep( 12 );
				expect( binding.FirstRawStep ).toBe( -1 );
				step( 22, 3, 2 );
				service.ConfirmRenderStep( 13 );
				expect( binding ).toMatchObject( { Epoch: 2,
					FirstRawStep: 22, FirstLogicalStep: 13 } );

				service.SetLegacyPose( 9, transform );
				step( 23, 4, 2 );
				service.RemoveBody( 9 );
				service.ConfirmRenderStep( 14 );
				expect( binding.FirstRawStep ).toBe( -1 );
				// Reusing the id/slot must not reuse the old pose evidence.
				spawn();
				step( 24, 5, 2, false );
				service.ConfirmRenderStep( 15 );
				expect( service.GetRenderBinding( 9 )!.FirstRawStep )
					.toBe( -1 );
			},
		);
	}

	it( "discards pending pose evidence when the world resets", async () => {
		const { service } = create();

		service.SpawnLegacyBody( {
			entityId: 9, bodyType: EPhysBodyType.Dynamic, shape: box,
			transform, layer: 1, mask: -1, renderSlot: 0,
		} );
		service.HandleMessage( {
			state: EPhysState.Step, step: 12, epoch: 1, renderVersion: 1,
			bodyCount: 1,
			bodies: new Float64Array(
				[9, ...transform, 0, 0, 0, 0, 0, 0],
			).buffer,
			characterCount: 0, characters: new ArrayBuffer( 0 ), overlaps: null,
		} );
		const previous = service.GetRenderBinding( 9 )!;

		service.Failed = true;
		await service.ResetLegacyWorld( { gravity: [0, -20, 0] } );
		service.Failed = false;
		service.ConfirmRenderStep( 1 );
		expect( previous.FirstRawStep ).toBe( -1 );
		expect( service.GetRenderBinding( 9 ) ).toBeUndefined();
	} );

	it(
		"spawns bodies with exactly the fields given, and tracks their kinds "
			+ "and state",
		() => {
			const { service, commands } = create();
			service.SpawnLegacyBody(
				{
					entityId: 1,
					bodyType: EPhysBodyType.Static,
					shape: box,
					transform,
					layer: 1,
					mask: -1,
				},
			);
			service.SpawnLegacyBody( {
				entityId: 2, bodyType: EPhysBodyType.Dynamic, shape: box,
				transform,
				layer: 16, mask: -1,
				objectKind: EPhysObjectKind.Solid, mass: 3,
				continuousDetection: true,
			} );
			service.SpawnLegacyBody(
				{
					entityId: 3,
					bodyType: EPhysBodyType.Kinematic,
					shape: box,
					transform,
					layer: 2,
					mask: -1,
					objectKind: EPhysObjectKind.Trigger,
				},
			);
			service.Flush();

			const [
				staticBody,
				dynamicBody,
				kinematicBody,
			] = commands() as Extract<
				FPhysicsCommand,
				{ operation: EPhysOpType.SpawnBody; }
			>[];
			expect( staticBody ).not.toHaveProperty( "mass" );
			expect( staticBody ).not.toHaveProperty( "continuousDetection" );
			expect( staticBody!.objectKind ).toBe( EPhysObjectKind.Solid );
			expect( dynamicBody )
				.toMatchObject(
					{
						mass: 3,
						continuousDetection: true,
						bodyType: EPhysBodyType.Dynamic,
					},
				);
			expect( kinematicBody!.objectKind ).toBe( EPhysObjectKind.Trigger );

			expect( service.GetKind( 1 ) ).toBe( EPhysObjectKind.Solid );
			expect( service.GetKind( 3 ) ).toBe( EPhysObjectKind.Trigger );
			// statics have no state
			expect( service.GetLegacyBodyState( 1 ) ).toBeUndefined();
			expect( service.GetLegacyBodyState( 2 )?.Position.ToTuple() )
				.toEqual( [1, 2, 3] );
			expect( service.GetLegacyBodyState( 2 )?.Rotation.ToTuple() )
				.toEqual( [0, 0, 0, 1] );

			service.RemoveBody( 2 );
			expect( service.GetLegacyBodyState( 2 ) ).toBeUndefined();
			expect( service.GetKind( 2 ) ).toBeUndefined();
		},
	);

	it( "converts native character intent and optional velocity", () => {
		const { service, commands } = create();
		const directions = [
			[1, 0, 0], [-1, 0, 0], [0, 1, 0],
			[0, -1, 0], [0, 0, 1], [0, 0, -1],
		] as const;

		for ( const direction of directions ) {
			const v = FVec3.FromTuple( direction );
			service.SetCharacterIntent( 9, v, true, true, 10, v );
			service.Flush();
			const intent = commands().at( -1 )!;
			const wire = [v.X, v.Z, v.Y === 0 ? 0 : -v.Y];
			expect( intent ).toMatchObject( {
				operation: EPhysOpType.CharacterIntent,
				wish: wire, velocity: wire, jump: true, noclip: true,
			} );
		}
		service.SetCharacterIntent( 9, new FVec3(), false, false, 10 );
		service.Flush();
		expect( commands().at( -1 ) ).not.toHaveProperty( "velocity" );
	} );

	it( "converts character velocity commands from all native axes", () => {
		const { service, commands } = create();
		const directions = [
			[1, 0, 0], [-1, 0, 0], [0, 1, 0],
			[0, -1, 0], [0, 0, 1], [0, 0, -1],
		] as const;

		for ( const [id, v] of directions.entries() ) {
			service.MoveCharacter( id, new FVec3( ...v ), 2, 4,
				{ skinWidth: 0.1 } );
		}
		service.Flush();
		for ( const [id, v] of directions.entries() ) {
			expect( commands()[id] ).toMatchObject( {
				operation: EPhysOpType.MoveCharacter, entityId: id,
				velocity: [v[0], v[2], v[1] === 0 ? 0 : -v[1]],
				layer: 2, mask: 4, options: { skinWidth: 0.1 },
			} );
		}
	} );

	it( "shares character snapshot views without reusing removed state", () => {
		const { service } = create();
		const state = service.RegisterCharacter( 20 );
		const legacy = service.GetLegacyCharacterState( 20 )!;
		expect( state.FloorNormal.ToTuple() ).toEqual( [0, 0, 1] );
		expect( legacy.FloorNormal.ToTuple() ).toEqual( [0, 1, 0] );
		const directions = [
			[1, 0, 0], [-1, 0, 0], [0, 1, 0],
			[0, -1, 0], [0, 0, 1], [0, 0, -1],
		] as const;

		for ( const [step, v] of directions.entries() ) {
			const characters = Float64Array.of(
				20, step % 2, v[0], v[1], v[2], 42, v[0], v[1], v[2],
			);
			service.HandleMessage( {
				state: EPhysState.Step, step, bodyCount: 0,
				bodies: new ArrayBuffer( 0 ), characterCount: 1,
				characters: characters.buffer, overlaps: null,
			} );
			expect( service.GetCharacterState( 20 ) ).toBe( state );
			expect( service.GetLegacyCharacterState( 20 ) ).toBe( legacy );
			expect( state.Velocity.ToTuple() )
				.toEqual( [v[0], v[2] === 0 ? 0 : -v[2], v[1]] );
			expect( state.FloorNormal.ToTuple() )
				.toEqual( state.Velocity.ToTuple() );
			expect( legacy.Velocity.ToTuple() ).toEqual( [...v] );
			expect( state.IsOnFloor ).toBe( legacy.IsOnFloor );
			expect( state.GroundEntityId ).toBe( 42 );
		}
		service.RemoveBody( 20 );
		expect( service.GetLegacyCharacterState( 20 ) ).toBeUndefined();
		const replacement = service.RegisterCharacter( 20 );
		expect( replacement ).not.toBe( state );
		legacy.Velocity.Set( 1, 2, 3 );
		expect( state.Velocity.ToTuple() ).toEqual( [1, -3, 2] );
		expect( replacement.Velocity.ToTuple() ).toEqual( [0, 0, 0] );
	} );

	it( "translates every body command", () => {
		const { service, commands } = create();
		const characterState = service.RegisterCharacter( 5 );
		expect( characterState.IsOnFloor ).toBe( false );
		expect( service.GetCharacterState( 5 ) ).toBe( characterState );

		service.RemoveBody( 5 );
		service.SetLegacyPose( 1, transform );
		service.SetLegacyKinematicTarget( 1, transform );
		service.SetLegacyLinearVelocity( 1, new FVec3( 1, 2, 3 ) );
		service.SetLegacyAngularVelocity( 1, new FVec3( 4, 5, 6 ) );
		service.ApplyLegacyImpulse( 1, new FVec3( 0, 1, 0 ) );
		service.ApplyLegacyImpulse( 1, new FVec3( 0, 1, 0 ), new FVec3( 1, 0, 0 ) );
		service.SetAwake( 1, true );
		service.MoveLegacyCharacter( 1, new FVec3( 0, 0, -1 ), 2, -1 );
		service.MoveLegacyCharacter(
			1,
			new FVec3( 0, 0, -1 ),
			2,
			-1,
			{ skinWidth: 0.1 },
		);
		service.Flush();

		expect( commands().map( ( c ) => c.operation ) ).toEqual( [
			EPhysOpType.RemoveBody, EPhysOpType.SetPose,
			EPhysOpType.SetKinematicTarget, EPhysOpType.SetLinearVelocity,
			EPhysOpType.SetAngularVelocity,
			EPhysOpType.ApplyImpulse, EPhysOpType.ApplyImpulse,
			EPhysOpType.SetAwake, EPhysOpType.MoveCharacter,
			EPhysOpType.MoveCharacter,
		] );
		expect( commands()[5] )
			.toMatchObject( { impulse: [0, 1, 0], offset: [0, 0, 0] } );
		expect( commands()[6] ).toMatchObject( { offset: [1, 0, 0] } );
		expect( commands()[8] ).not.toHaveProperty( "options" );
		expect( commands()[9] )
			.toMatchObject( { options: { skinWidth: 0.1 } } );
		// removed with its body
		expect( service.GetCharacterState( 5 ) ).toBeUndefined();
	} );

	it(
		"queries return promises that resolve with the physics worker's answer",
		async () => {
			const { service, commands } = create();
			const cast = service.SweepSphere(
				new FVec3( 0, 1, 0 ),
				new FVec3( 0, 0, -1 ),
				10,
				0.1,
				-1,
				1,
			);
			const castExcluding = service.SweepSphere(
				new FVec3( 0, 1, 0 ),
				new FVec3( 0, 0, -1 ),
				10,
				0.1,
				-1,
				1,
				7,
			);
			const projectile = service.SweepProjectile(
				4,
				new FVec3(),
				new FVec3( 0, 0, -1 ),
				0.016,
				0.1,
				4,
				1,
			);
			const awake = service.IsAwake( 9 );
			service.Flush();

			const queries = commands()
				.filter(
					( c ): c is Extract<
						FPhysicsCommand,
						{ operation: EPhysOpType.Query; }
					> => c.operation === EPhysOpType.Query,
				);
			expect( queries.map( ( q ) => q.query.type ) )
				.toEqual(
					[
						EPhysQueryType.SweepSphere,
						EPhysQueryType.SweepSphere,
						EPhysQueryType.SweepProjectile,
						EPhysQueryType.AwakeState,
					],
				);
			expect( queries[0]!.query ).not.toHaveProperty( "excludeEntityId" );
			expect( queries[1]!.query ).toMatchObject( { excludeEntityId: 7 } );

			const hit = {
				hit: true,
				position: [0, 0, 0],
				point: [0, 0, 0],
				normal: [0, 1, 0],
				distance: 3,
				hitEntityId: 2,
			};
			service.HandleMessage(
				Answer( {
					queryId: queries[0]!.queryId,
					result: hit as never,
				} ),
			);
			service.HandleMessage(
				Answer( {
					queryId: queries[1]!.queryId,
					result: { ...hit, hit: false } as never,
				} ),
			);
			service.HandleMessage(
				Answer( {
					queryId: queries[2]!.queryId,
					result: { hit: false } as never,
				} ),
			);
			service.HandleMessage(
				Answer( {
					queryId: queries[3]!.queryId,
					result: { awake: true },
				} ),
			);
			// nobody waits for it
			service.HandleMessage(
				Answer( {
					queryId: 12345,
					result: { awake: false },
				} ),
			);

			await expect( cast ).resolves
				.toMatchObject( { hit: true, distance: 3 } );
			await expect( castExcluding ).resolves
				.toMatchObject( { hit: false } );
			await expect( projectile ).resolves.toMatchObject( { hit: false } );
			await expect( awake ).resolves.toBe( true );
		},
	);

	it(
		"applies step snapshots to bodies and characters, and reports overlap "
			+ "transitions",
		() => {
			const { service } = create();
			service.SpawnLegacyBody(
				{
					entityId: 10,
					bodyType: EPhysBodyType.Dynamic,
					shape: box,
					transform,
					layer: 1,
					mask: -1,
				},
			);
			const character = service.RegisterCharacter( 20 );
			const steps: { step: number; overlaps: unknown[]; }[] = [];
			service.OnStep = ( step, overlaps ) => steps.push(
				{ step, overlaps },
			);

			const bodies = new Float64Array( BODY_STRIDE * 2 );
			bodies.set( [10, 7, 8, 9, 0, 0, 0, 1, 1, 2, 3, 4, 5, 6], 0 );
			// removed on our side meanwhile
			bodies.set(
				[999, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
				BODY_STRIDE,
			);
			const characters = new Float64Array( CHARACTER_STRIDE * 2 );
			characters.set( [20, 1, 0, 1, 0, 33, 4, 5, 6], 0 );
			// unknown character
			characters.set( [777, 1, 0, 1, 0, 0, 0, 0, 0], CHARACTER_STRIDE );

			service.HandleMessage( {
				state: EPhysState.Step, step: 5, bodyCount: 2,
				bodies: bodies.buffer,
				characterCount: 2, characters: characters.buffer,
				overlaps: new Int32Array( [1, 2, 1, 3, 4, 0] ),
			} );

			const state = service.GetLegacyBodyState( 10 )!;
			expect( state.Position.ToTuple() ).toEqual( [7, 8, 9] );
			expect( state.LinearVelocity.ToTuple() ).toEqual( [1, 2, 3] );
			expect( state.AngularVelocity.ToTuple() ).toEqual( [4, 5, 6] );
			expect( character )
				.toMatchObject( { IsOnFloor: true, GroundEntityId: 33 } );
			expect( character.Velocity.ToTuple() ).toEqual( [4, -6, 5] );
			expect( steps )
				.toEqual(
					[
						{
							step: 5,
							overlaps: [
								{ entityA: 1, entityB: 2, entered: true },
								{ entityA: 3, entityB: 4, entered: false },
							],
						},
					],
				);

			service.HandleMessage(
				{
					state: EPhysState.Step,
					step: 6,
					bodyCount: 0,
					bodies: new ArrayBuffer( 0 ),
					characterCount: 0,
					characters: new ArrayBuffer( 0 ),
					overlaps: null,
				},
			);
			expect( steps[1] ).toEqual( { step: 6, overlaps: [] } );
		},
	);

	it( "reports applied SDF samples at the completed physics step", () => {
		const { service } = create();
		const changes = vi.fn();
		const sample = {
			Epoch: 9, Version: 3, Ids: new Uint32Array( [ 17 ] ),
			Data: new Float32Array( 20 ),
		};
		const step = {
			state: EPhysState.Step as const, step: 12,
			bodyCount: 0, bodies: new ArrayBuffer( 0 ),
			characterCount: 0, characters: new ArrayBuffer( 0 ),
			overlaps: null,
		};

		service.OnSdfState = changes;
		service.HandleMessage( { ...step, epoch: 4, sdfState: sample } );
		expect( changes ).toHaveBeenCalledWith( 12, 4, sample );
		service.HandleMessage( { ...step, step: 13 } );
		expect( changes ).toHaveBeenCalledTimes( 1 );
		service.HandleMessage( { ...step, sdfState: null } );
		expect( changes ).toHaveBeenLastCalledWith( 12, 0, null );
		service.OnSdfState = null;
		service.HandleMessage( { ...step, sdfState: sample } );
	} );

	it( "a step without an OnStep listener is simply applied", () => {
		const { service } = create();
		service.SpawnLegacyBody(
			{
				entityId: 10,
				bodyType: EPhysBodyType.Dynamic,
				shape: box,
				transform,
				layer: 1,
				mask: -1,
			},
		);
		const bodies = new Float64Array( BODY_STRIDE );
		bodies.set( [10, 1, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0] );
		service.HandleMessage(
			{
				state: EPhysState.Step,
				step: 1,
				bodyCount: 1,
				bodies: bodies.buffer,
				characterCount: 0,
				characters: new ArrayBuffer( 0 ),
				overlaps: new Int32Array( [1, 2, 1] ),
			},
		);
		expect( service.GetLegacyBodyState( 10 )!.Position.ToTuple() )
			.toEqual( [1, 1, 1] );
	} );

	it(
		"ResetWorld clears state, sets gravity, ignores in-flight snapshots "
			+ "until acknowledged, and resolves on the ack",
		async () => {
			const { service, port, commands } = create();
			service.SpawnLegacyBody(
				{
					entityId: 10,
					bodyType: EPhysBodyType.Dynamic,
					shape: box,
					transform,
					layer: 1,
					mask: -1,
				},
			);
			service.RegisterCharacter( 20 );
			// dropped by the reset
			service.SweepSphere(
				new FVec3(),
				new FVec3( 0, 1, 0 ),
				1,
				0.1,
				1,
				1,
			);

			let done = false;
			const reset = service.ResetLegacyWorld( { gravity: [0, -9.8, 0] } )
				.then( () => {
					done = true;
				} );
			expect( service.Gravity.ToTuple() ).toEqual( [0, 0, -9.8] );
			expect( service.GetLegacyBodyState( 10 ) ).toBeUndefined();
			expect( service.GetCharacterState( 20 ) ).toBeUndefined();
			// the stale spawn/query are gone
			expect( commands().map( ( c ) => c.operation ) )
				.toEqual( [EPhysOpType.ResetWorld, EPhysOpType.Sync] );

			const stale = new Float64Array( BODY_STRIDE );
			stale.set( [10, 5, 5, 5, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0] );
			service.SpawnLegacyBody(
				{
					entityId: 10,
					bodyType: EPhysBodyType.Dynamic,
					shape: box,
					transform,
					layer: 1,
					mask: -1,
				},
			);
			service.HandleMessage(
				{
					state: EPhysState.Step,
					step: 1,
					bodyCount: 1,
					bodies: stale.buffer,
					characterCount: 0,
					characters: new ArrayBuffer( 0 ),
					overlaps: null,
				},
			);
			// the old world's snapshot was ignored
			expect( service.GetLegacyBodyState( 10 )!.Position.ToTuple() )
				.toEqual( [1, 2, 3] );

			await Promise.resolve();
			expect( done ).toBe( false );
			const sync = commands()
				.find( ( c ) => c.operation === EPhysOpType.Sync ) as {
				token: number;
			};
			service.HandleMessage(
				{ state: EPhysState.SyncAck, token: sync.token },
			);
			await reset;
			expect( done ).toBe( true );
			expect( port.sent.length ).toBeGreaterThan( 0 );

			const fresh = new Float64Array( BODY_STRIDE );
			fresh.set( [10, 6, 6, 6, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0] );
			service.HandleMessage(
				{
					state: EPhysState.Step,
					step: 2,
					bodyCount: 1,
					bodies: fresh.buffer,
					characterCount: 0,
					characters: new ArrayBuffer( 0 ),
					overlaps: null,
				},
			);
			// snapshots flow again
			expect( service.GetLegacyBodyState( 10 )!.Position.ToTuple() )
				.toEqual( [6, 6, 6] );
		},
	);

	it( "Sync sends a marker and resolves on its ack", async () => {
		const { service, commands } = create();
		const sync = service.Sync();
		const marker = commands()
			.find( ( c ) => c.operation === EPhysOpType.Sync ) as {
			token: number;
		};
		service.HandleMessage(
			{ state: EPhysState.SyncAck, token: marker.token },
		);
		await sync;
	} );

	it( "announces readiness", () => {
		const { service } = create();
		const ready = vi.fn();
		service.OnReady = ready;
		expect( service.Ready ).toBe( false );
		service.HandleMessage( { state: EPhysState.Ready } );
		expect( service.Ready ).toBe( true );
		expect( ready ).toHaveBeenCalledOnce();

		const noListener = create().service;
		// OnReady unset: still fine
		noListener.HandleMessage( { state: EPhysState.Ready } );
		expect( noListener.Ready ).toBe( true );
	} );

	it( "after a failed wasm load nothing is sent or awaited", async () => {
		const { service, port } = create();
		const ready = vi.fn();
		service.OnReady = ready;
		service.HandleMessage( { state: EPhysState.Failed, message: "404" } );

		expect( service.Failed ).toBe( true );
		expect( service.FailureMessage ).toBe( "404" );
		// boot must not wait for a "ready" that will never come
		expect( ready ).toHaveBeenCalledOnce();

		service.SetAwake( 1, true );
		service.Flush();
		await service.ResetLegacyWorld( { gravity: [0, -1, 0] } );
		await service.Sync();
		expect( port.sent ).toEqual( [] );
		expect( service.Gravity.ToTuple() ).toEqual( [0, 0, -1] );

		const noListener = create().service;
		// OnReady unset: still fine
		noListener.HandleMessage( { state: EPhysState.Failed, message: "x" } );
		expect( noListener.Failed ).toBe( true );
	} );

	it( "Quat tuples survive the round trip into body state", () => {
		const { service } = create();
		service.SpawnLegacyBody(
			{
				entityId: 1,
				bodyType: EPhysBodyType.Dynamic,
				shape: box,
				transform: [0, 0, 0, 0, 1, 0, 0],
				layer: 1,
				mask: -1,
			},
		);
		expect( service.GetLegacyBodyState( 1 )!.Rotation.ToTuple() )
			.toEqual( [0, 1, 0, 0] );
	} );
} );

describe( "InputService: the cursor and the wheel (free-cursor scenes)", () => {
	it(
		"knows where the cursor is on the game view and when it left; wheel "
			+ "steps add up until read, only while playing",
		async () => {
			const {
				CSInputService,
			} = await import( "../Source/Engine/Services/InputService" );
			const {
				EInputEvtType,
			} = await import( "../Source/Workers/Common/CommonEnums" );
			const input = new CSInputService();
			expect( input.Cursor ).toBeNull();
			input.Handle(
				{
					kind: EInputEvtType.PointerMove,
					dx: 1,
					dy: 1,
					x: 0.25,
					y: 0.75,
				},
			);
			expect( input.Cursor ).toBeNull(); // not playing: nothing to report
			input.CapturePlayerInput = true;
			input.Handle(
				{
					kind: EInputEvtType.PointerMove,
					dx: 1,
					dy: 1,
					x: 0.25,
					y: 0.75,
				},
			);
			expect( input.Cursor ).toEqual( [0.25, 0.75] );
			// a locked pointer has no position: the last one stays
			input.Handle( { kind: EInputEvtType.PointerMove, dx: 3, dy: 0 } );
			expect( input.Cursor ).toEqual( [0.25, 0.75] );
			input.Handle( { kind: EInputEvtType.PointerLeave } );
			expect( input.Cursor ).toBeNull();
			input.Handle( { kind: EInputEvtType.Wheel, dy: 100 } );
			input.Handle( { kind: EInputEvtType.Wheel, dy: 100 } );
			expect( input.ConsumeWheel() ).toBe( 200 );
			expect( input.ConsumeWheel() ).toBe( 0 );
			input.CapturePlayerInput = false;
			input.Handle( { kind: EInputEvtType.Wheel, dy: 100 } );
			input.CapturePlayerInput = true;
			// what turned while not playing doesn't count
			expect( input.ConsumeWheel() ).toBe( 0 );
			input.Handle( { kind: EInputEvtType.Wheel, dy: -50 } );
			input.Handle( { kind: EInputEvtType.ReleaseAll } );
			expect( input.ConsumeWheel() ).toBe( 0 );
		},
	);

	it( "UiService reports a finished scene with its cursor mode", async () => {
		const {
			CSUiService,
		} = await import( "../Source/Engine/Services/UiService" );
		const {
			EUiMsg,
		} = await import( "../Source/Workers/Common/CommonEnums" );
		const sent: unknown[] = [];
		const ui = new CSUiService(
			{ postMessage: ( m: unknown ) => sent.push( m ) } as never,
		);
		ui.LoadFinished( "top-down", "free" );
		ui.LoadFinished( "room" );
		expect( sent )
			.toEqual(
				[
					{
						type: EUiMsg.LoadFinished,
						sceneId: "top-down",
						cursor: "free",
					},
					{
						type: EUiMsg.LoadFinished,
						sceneId: "room",
						cursor: "locked",
					},
				],
			);
	} );
} );

it( "preserves legacy Core service constructors", () => {
	expect( AudioApi.AudioService ).toBe( AudioApi.CSAudioService );
	expect( UiApi.UiService ).toBe( UiApi.CSUiService );
	expect( CheatsApi.CheatsService ).toBe( CheatsApi.CSCheatsService );
	expect( InputApi.InputService ).toBe( InputApi.CSInputService );
	expect( SdfApi.SdfService ).toBe( SdfApi.CSSdfService );
	expect( RenderApi.RenderService ).toBe( RenderApi.CSRenderService );
} );
