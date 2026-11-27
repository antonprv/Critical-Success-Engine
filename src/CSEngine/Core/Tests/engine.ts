// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { SentCommands } from "./SentCommands";
import { DataAssets } from "../Source/Engine/Data/DataAsset";
import {
	CSMemoryBackend,
	CSSettingsStorage,
} from "../Source/Engine/Storage/SettingsStorage";
import { CSSettingsService } from "../Source/Engine/Services/SettingsService";
import { CSCheatsService } from "../Source/Engine/Services/CheatsService";
import { TestProjectInput } from "./InputFixture";
import { vi } from "vitest";
import type {
	IEngineContext,
	FTimeInfo,
} from "../Source/Engine/Core/EngineContext";
import type { CSEntityWorld } from "../Source/Engine/Core/EntityWorld";
import { CSAudioService } from "../Source/Engine/Services/AudioService";
import { CSInputService } from "../Source/Engine/Services/InputService";
import { CSPhysicsService } from "../Source/Engine/Services/PhysicsService";
import { CSRenderService } from "../Source/Engine/Services/RenderService";
import { CSUiService } from "../Source/Engine/Services/UiService";
import {
	EInputEvtType,
	EPhysState,
	EUiMsg,
} from "../Source/Workers/Common/CommonEnums";
import type {
	FPhysicsCommand,
	FPhysicsToGameLogicMessage,
} from "../Source/Workers/Protocol/PhysicsGameLogicProtocol";
import {
	BODY_STRIDE,
	CHARACTER_STRIDE,
} from "../Source/Workers/Protocol/TransformProtocol";
import { FakePort } from "./Harness";
import { MakeWorld } from "./helpers";
import { EngineContainers } from "../Source/Engine/DI/EngineContainers";
import { GameUiInstaller } from "@cse/ui/game";

type Tuple3 = [number, number, number];

export interface BodySnapshot { id: number; pos: Tuple3;
	quat?: [number, number, number, number]; linear?: Tuple3;
	angular?: Tuple3; }
export interface CharacterSnapshot { id: number; onFloor: boolean;
	ground?: number; velocity?: Tuple3; normal?: Tuple3; }

/** The message PhysicsWorker would post for one step. */
export function StepMessage(
	bodies: BodySnapshot[] = [],
	characters: CharacterSnapshot[] = [],
	overlaps: number[] | null = null,
): FPhysicsToGameLogicMessage {
	const bodyBuffer = new Float64Array( bodies.length * BODY_STRIDE );
	bodies.forEach(
		( b, i ) => bodyBuffer.set(
			[
				b.id,
				...b.pos,
				...( b.quat ?? [0, 0, 0, 1] ),
				...( b.linear ?? [0, 0, 0] ),
				...( b.angular ?? [0, 0, 0] ),
			],
			i * BODY_STRIDE,
		),
	);

	const characterBuffer = new Float64Array(
		characters.length * CHARACTER_STRIDE,
	);
	characters.forEach(
		( c, i ) => characterBuffer.set(
			[
				c.id,
				c.onFloor ? 1 : 0,
				...( c.normal ?? [0, 1, 0] ),
				c.ground ?? 0,
				...( c.velocity ?? [0, 0, 0] ),
			],
			i * CHARACTER_STRIDE,
		),
	);

	return {
		state: EPhysState.Step, step: 0,
		bodyCount: bodies.length, bodies: bodyBuffer.buffer,
		characterCount: characters.length, characters: characterBuffer.buffer,
		overlaps: overlaps ? new Int32Array( overlaps ) : null,
	};
}

/**
 * The real engine services over fake ports + a real EntityWorld: components run
 * exactly as in the game, and every message they send is recorded.
 */
export function MakeEngine() {
	const ports = {
		physics: new FakePort(),
		render: new FakePort(),
		ui: new FakePort(),
		audio: new FakePort(),
	};
	const time: FTimeInfo = {
		Delta: 1 / 60,
		FixedDelta: 1 / 60,
		Elapsed: 0,
		FrameCount: 0,
		PhysicsStepCount: 0,
		RenderStep: 0,
	};
	const scenes = {
		CurrentSceneId: "test" as string | null,
		IsLoading: false,
		Load: vi.fn( () => Promise.resolve() ),
	};
	const physics = new CSPhysicsService( ports.physics as never );
	const input = new CSInputService();
	// the usual controls (a test fixture: the engine has no actions of its own)
	input.System.Install( TestProjectInput );

	const { engine, world } = MakeWorld( {
		Physics: physics,
		Render: new CSRenderService( ports.render as never ),
		Input: input,
		Ui: new CSUiService( ports.ui as never ),
		Settings: new CSSettingsService(),
		Cheats: new CSCheatsService(),
		Storage: new CSSettingsStorage( new CSMemoryBackend() ),
		// no project data: components use their classes' defaults (a test gives
		// its own)
		Data: DataAssets.Loaded( {} ),
		Audio: new CSAudioService( ports.audio as never ),
		Scenes: scenes as never,
		Time: time,
	} );
	// the game's DI container, as the runtime makes it: the engine's
	// subsystems and the UI plugin's GameUi (resolved when a component asks)
	( engine as { Container: unknown; } ).Container = new EngineContainers(
		engine,
		[new GameUiInstaller()],
	).Root;

	let physicsSeen = 0;

	return {
		engine: engine as IEngineContext, world: world as CSEntityWorld, ports,
		time, scenes, physics, input,

		/**
		 * Flushes queued physics commands and returns every command sent since
		 * the previous call.
		 */
		Commands(): FPhysicsCommand[] {
			physics.Flush();
			const batches = ports.physics.sent.slice( physicsSeen );
			physicsSeen = ports.physics.sent.length;
			return batches.flatMap( SentCommands );
		},

		/**
		 * Feeds a physics step to the services, then runs the same hooks the
		 * runtime runs for a step.
		 */
		Step(
			bodies: BodySnapshot[] = [],
			characters: CharacterSnapshot[] = [],
			overlaps: number[] | null = null,
			dt = 1 / 60,
		): void {
			physics.HandleMessage(
				StepMessage( bodies, characters, overlaps ),
			);
			world.FlushLifecycle();
			world.RunPhysicsSync();
			world.RunPhysicsUpdate( dt );
			input.EndPhysicsStep();
			world.FlushDestroyed();
		},

		/** One rendered frame's hooks. */
		Frame( dt = 1 / 60 ): void {
			time.Delta = dt;
			world.FlushLifecycle();
			world.RunInputUpdate( input, dt );
			world.RunUpdate( dt );
			world.RunUiUpdate( engine.Ui, dt );
			world.FlushDestroyed();
			input.EndFrame();
		},

		/** Everything the UI service has sent. */
		uiMessages: ( type: EUiMsg ) => ( ports.ui.sent as {
			type: EUiMsg;
		}[] ).filter( ( m ) => m.type === type ) as unknown as Record<
			string,
			unknown
		>[],

		Press( code: string ): void {
			input.Handle( { kind: EInputEvtType.KeyDown, code } );
		},
		Release( code: string ): void {
			input.Handle( { kind: EInputEvtType.KeyUp, code } );
		},
	};
}

export type TestEngine = ReturnType<typeof MakeEngine>;
