// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The last few situations that only happen at the edges: a camera looking
// straight up, messages arriving early, odd stacks.

import { describe, expect, it, vi } from "vitest";
import {
	CameraComponent,
} from "../Source/Engine/Components/Camera/CameraComponent";
import {
	MoverComponent,
} from "../Source/Engine/Components/Mover/MoverComponent";
import { Comp, Ent } from "../Source/Engine/Core/EntityManifest";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import { Logger } from "../Source/Logging/Logger";
import {
	EMenuMode,
	EPhysBodyType,
	EPhysObjectKind,
	EPhysOpType,
	EPhysOpType as Op,
	EPhysShape,
	EPhysState,
	ERenderMsg,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import type {
	IPhysicsBridgeExports,
} from "../Source/Workers/Physics/PhysicsBridgeContract";
import { CSPhysicsWorldBridge } from "../Source/Workers/Physics/PhysicsWorld";
import { CSUiController } from "../Source/Workers/Ui/UiController";
import { MakeEngine } from "./engine";
import { Harness } from "./Harness";
import { BridgeView, SilenceConsole } from "./helpers";

describe( "a camera looking straight up or down", () => {
	function Rig() {
		const t = MakeEngine();
		t.world.Spawn(
			Ent(
				"Camera",
				[
					Comp(
						CameraComponent,
						{ TargetName: "Player", MaxPitch: 90 },
					),
				],
			),
		);
		const player = t.world.Spawn(
			Ent(
				"Player",
				[Comp( MoverComponent, { MoveInPhysics: false } )],
				{ coordinateVersion: 1, position: [0, 1.2, 0] },
			),
		);
		t.world.FlushLifecycle();
		t.input.CapturePlayerInput = true;
		t.world.FindByName( "Camera" )!
			.GetComponent( CameraComponent )!.Pitch = 90;
		const lastMove = () => t.Commands()
			.filter( ( c ) => c.operation === EPhysOpType.MoveCharacter )
			.at( -1 ) as { velocity: number[]; } | undefined;
		const stand = (): void => t.Step(
			[{ id: player.Id, pos: [0, 1.2, 0] }],
			[{ id: player.Id, onFloor: true }],
		);

		return { t, player, lastMove, stand };
	}

	it(
		"walking: W has no horizontal 'forward' to go to, so the player stays "
			+ "put (no NaN); strafing still works",
		() => {
			const { t, lastMove, stand } = Rig();
			t.Press( "KeyW" );
			stand();
			stand();
			const velocity = lastMove()!.velocity;
			expect( velocity.every( Number.isFinite ) ).toBe( true );
			expect( Math.hypot( velocity[0]!, velocity[2]! ) ).toBeCloseTo( 0 );

			t.Release( "KeyW" );
			t.Press( "KeyD" );
			stand();
			stand();
			expect( lastMove()!.velocity[0] ).toBeGreaterThan( 0 );
		},
	);

	it( "noclip: W flies straight up", () => {
		const { t, player, lastMove, stand } = Rig();
		player.GetComponent( MoverComponent )!.SetNoclip( true );
		t.Press( "KeyW" );
		stand();
		expect( lastMove()!.velocity[1] )
			.toBeCloseTo( player.GetComponent( MoverComponent )!.NoclipSpeed );
	} );
} );

describe( "GameLogicRuntime boot order", () => {
	it(
		"a renderer that was ready before Boot() is not waited for again",
		async () => {
			const harness = new Harness(
				new SceneRegistry().Register(
					{ id: "a", name: "a", description: "", entities: [] },
				),
			);
			harness.render.Receive( { type: ERenderMsg.Ready } );
			harness.physics.Receive( { state: EPhysState.Ready } );
			const boot = harness.runtime.Boot();
			await harness.Pump();
			await boot;
			expect( harness.runtime.Context.Scenes.CurrentSceneId ).toBe( "a" );
		},
	);
} );

describe( "GameLogicRuntime start scene", () => {
	async function BootWith( start: string | null ): Promise<string | null> {
		const harness = new Harness(
			new SceneRegistry()
				.Register(
					{ id: "a", name: "a", description: "", entities: [] },
				)
				.Register(
					{ id: "b", name: "b", description: "", entities: [] },
				),
		);
		harness.runtime.StartScene = start;
		harness.render.Receive( { type: ERenderMsg.Ready } );
		harness.physics.Receive( { state: EPhysState.Ready } );
		const boot = harness.runtime.Boot();
		await harness.Pump();
		await boot;
		return harness.runtime.Context.Scenes.CurrentSceneId;
	}

	it(
		"starts in the scene asked for (the page's ?scene=), else the first; "
			+ "an unknown one is the first too",
		async () => {
			expect( await BootWith( "b" ) ).toBe( "b" );
			expect( await BootWith( null ) ).toBe( "a" );
			expect( await BootWith( "nope" ) ).toBe( "a" );
		},
	);
} );

describe( "Logger call sites", () => {
	it(
		"falls back to 'unknown' when the stack is too short to name the "
			+ "caller",
		() => {
			const log = SilenceConsole();
			const limit = Error.stackTraceLimit;
			Error.stackTraceLimit = 1;
			try {
				Logger.LogInfo( "short stack" );
			} finally {
				Error.stackTraceLimit = limit;
			}
			expect( String( log.log.mock.calls[0]![0] ) )
				.toBe( "[unknown] short stack" );
		},
	);
} );

describe( "PhysicsWorld edge commands", () => {
	function Setup() {
		const bridge = new Proxy(
			{} as Record<string, ReturnType<typeof vi.fn>>,
			{
				get: ( target, name: string ) => ( target[name] ??= vi.fn(
					( ...args: unknown[] ) => ( name.startsWith( "Add" )
						? 1
						: name === "Step"
							? BridgeView( new Float64Array( 0 ) )
							: name === "GetLastOverlapEvents"
								? BridgeView( new Int32Array( 0 ) )
								: args.length
									? undefined
									: 0 ),
				) ),
			},
		);
		const world = new CSPhysicsWorldBridge(
			bridge as unknown as IPhysicsBridgeExports,
		);
		world.CreateWorld( { gravity: [0, -20, 0] } );
		return { bridge, world };
	}

	it(
		"SetPose on an ordinary (non-character) body only moves the body",
		() => {
			const { bridge, world } = Setup();
			world.ApplyCommands( [
				{
					operation: Op.SpawnBody,
					entityId: 1,
					bodyType: EPhysBodyType.Dynamic,
					shape: { shape: EPhysShape.Sphere, radius: 1 },
					transform: [0, 0, 0, 0, 0, 0, 1],
					layer: 1,
					mask: -1,
					objectKind: EPhysObjectKind.Solid,
				},
				{
					operation: Op.SetPose,
					entityId: 1,
					transform: [3, 3, 3, 0, 0, 0, 1],
				},
			], () => undefined );
			expect( bridge["SetBodyPose"] ).toHaveBeenCalledTimes( 1 );
		},
	);

	it( "a kinematic pose for an entity it does not know is ignored", () => {
		const { bridge, world } = Setup();
		world.ApplyCommands(
			[
				{
					operation: Op.SetKinematicTarget,
					entityId: 42,
					transform: [1, 1, 1, 0, 0, 0, 1],
				},
			],
			() => undefined,
		);
		world.Step( 1 / 60 );
		expect( bridge["SetBodyPose"] ).not.toHaveBeenCalled();
	} );
} );

describe( "UiController", () => {
	it(
		"a scene that fails to load before the player ever played brings back "
			+ "the START menu",
		() => {
			const ui = new CSUiController( () => undefined, () => undefined );
			ui.OnGameLogicMessage(
				{ type: EUiMsg.LoadFailed, sceneId: "x", message: "boom" },
			);
			expect( ui.State.menu )
				.toMatchObject( { visible: true, mode: EMenuMode.Start } );
		},
	);
} );
