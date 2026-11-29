// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { FPhysicsToSdf, FSdfToPhysics } from "@cse/sdf";
import { CSLogger } from "../Logging/Logger";
import { EPhysicsMsg, EPhysState } from "./Common/CommonEnums";
import type { IPhysicsBridgeExports } from "./Physics/PhysicsBridgeContract";
import { CSPhysicsWasmLoader } from "./Physics/PhysicsWasmLoader";
import { CSPhysicsWorldBridge } from "./Physics/PhysicsWorld";
import { CSPhysicsSnapshotSender } from "./Physics/PhysicsSnapshotSender";
import { ExposePerf, CSPerfSamples } from "../Engine/Diagnostics/PerfProbe";
import { AttachDiagnostics } from "../Engine/Diagnostics/DiagnosticsAgent";
import type {
	FGameLogicToPhysicsMessage,
	FPhysicsToGameLogicMessage,
} from "./Protocol/PhysicsGameLogicProtocol";
import type { FMainToPhysicsMessage } from "./Protocol/PhysicsProtocol";

let world: CSPhysicsWorldBridge | null = null;
let renderSnapshots: CSPhysicsSnapshotSender | null = null;
let physicsEpoch = 0;
let gameLogicPort: MessagePort | null = null;
let running = false;
/** Desired loop state, including commands received while the bridge loads. */
let requestedRunning = true;
let fixedTimestepMs = 1000 / 60;

// Commands that arrive before the wasm module has finished booting (GameLogic
// starts spawning as soon as it has a port, long before dotnet.js is ready) are
// queued here and replayed once the world exists.
let pendingMessages: FGameLogicToPhysicsMessage[] = [];
/** The SDF worker's chunks that came before the world was up. */
let pendingSdf: FSdfToPhysics[] = [];
let failed = false;

/**
 * The bridge: the native library where a desktop host gave one (PhysicsHost.ts,
 * Electron's utility process), else the WebAssembly build.
 */
function LoadBridge(): Promise<IPhysicsBridgeExports> {
	const native = ( globalThis as {
		__cseNativePhysics?: () => Promise<IPhysicsBridgeExports>;
	} ).__cseNativePhysics;

	return native ? native() : new CSPhysicsWasmLoader().Load();
}

// Own static buffer per realm - App.ts's timer doesn't flush this one.
CSLogger.SetupAutoFlush();

// Fixed-timestep loop with an accumulator: the callback may fire late or in
// bursts (setInterval drifts under load), but the simulation is always advanced
// in exact `fixedTimestepMs` steps, so dt fed to Step() never varies. At most
// MaxCatchUpSteps a tick (no spiral of death); a backlog past MaxBacklogMs (a
// stall: the tab in the background) is let go.
const MaxCatchUpSteps = 4;
const MaxBacklogMs = 250;
let loopHandle: ReturnType<typeof setInterval> | null = null;
let lastTickTime = 0;
let accumulator = 0;

/**
 * The parts of a physics step the bridge times (CSPhysics.StepPhase), as
 * perf channels.
 */
const StepPhaseNames = [
	"phase.sleep", "phase.bounds", "phase.broadphase", "phase.collisions",
	"phase.flush", "phase.solve",
	"phase.continuous", "phase.optimize", "phase.before", "phase.after",
];

/** What ApplySdf leaves of the time before the next step (timer slack). */
const SdfMarginMs = 2;
let sdfPort: MessagePort | null = null;

/**
 * The SDF worker sends the next chunks for moving edits once these are in.
 */
function SendSdfTaken( simulation: CSPhysicsWorldBridge ): void {
	for ( const epoch of simulation.TakeSdfTaken() ) {
		sdfPort?.postMessage(
			{ Type: "taken", Epoch: epoch } satisfies FPhysicsToSdf,
		);
	}
}

// Only ever called after "init" set the port (every caller runs from the
// loader's promise or the step loop it starts).
function Post(
	message: FPhysicsToGameLogicMessage,
	transfer: Transferable[] = [],
): void {
	( gameLogicPort as MessagePort ).postMessage( message, transfer );
}

/**
 * Command buffers read, back to the game logic with the next step or answers
 * (transferred, so they are its own again).
 */
let returning: ArrayBuffer[] = [];

/** The buffers going back, in the message and its transfer list. */
function TakeReturning( transfer: Transferable[] ): ArrayBuffer[] | null {
	if ( returning.length === 0 ) {
		return null;
	}
	const buffers = returning;

	returning = [];
	for ( const buffer of buffers ) {
		transfer.push( buffer );
	}
	return buffers;
}

/** What a batch sends back at once: sync acks, and its queries' answers. */
function Reply( message: FPhysicsToGameLogicMessage ): void {
	if ( message.state !== EPhysState.QueryResult ) {
		Post( message );
		return;
	}
	const transfer: Transferable[] = [message.results.buffer];

	message.buffers = TakeReturning( transfer );
	Post( message, transfer );
}

function Tick(): void {
	if ( !world ) {
		return;
	}

	const now = performance.now();
	const elapsed = now - lastTickTime;

	accumulator += elapsed;
	lastTickTime = now;

	let steps = 0;

	while ( accumulator >= fixedTimestepMs && steps < MaxCatchUpSteps ) {
		accumulator -= fixedTimestepMs;
		steps++;
		StepOnce( world );
	}
	// rebuilt SDF chunks in the time left before the next step is due (the
	// steps just taken have used some of it)
	if ( world.SdfQueued > 0 ) {
		const begin = perf.Begin();

		world.ApplySdf( now + FMath.Max(
			1,
			fixedTimestepMs - accumulator - SdfMarginMs,
		) );
		perf.End( "sdf", begin );
		SendSdfTaken( world );
	}
	// What is left is caught up by the next ticks: time is never dropped for
	// being a step or two behind (it was, and the physics ran slower than the
	// clock - "the balls hang in the air"). Only a stall (a tab in the
	// background) is let go, and counted.
	if ( accumulator > MaxBacklogMs ) {
		perf.Add( "droppedMs", accumulator );
		accumulator = 0;
	}
	perf.Add( "simulatedMs", steps * fixedTimestepMs );
	perf.Add( "realMs", elapsed );
}

/**
 * For the perf harness: "physics" (ms of each step), "bodies" (per step),
 * "commands" and "sdf" (ms taking in the game logic's commands, the SDF
 * worker's chunks).
 */
const perf = new CSPerfSamples();
ExposePerf( "Physics", perf );
// the console's link (stat overlays, the profiler)
AttachDiagnostics( "Physics", { Perf: perf } );

function StepOnce( simulation: CSPhysicsWorldBridge ): void {
	try {
		const begin = perf.Begin();
		const result = simulation.Step( fixedTimestepMs / 1000 );

		if ( renderSnapshots ) {
			const poses = simulation.RenderPoses!;

			renderSnapshots.SendPoses(
				result.step,
				poses.Count,
				poses.Data.buffer,
				simulation.RenderPoseBasis,
			);
		}
		perf.End( "physics", begin );
		perf.Add( "bodies", result.bodyCount );

		const phases = simulation.ReadStepPhases();

		for ( let k = 0; k < StepPhaseNames.length; k++ ) {
			perf.Add( StepPhaseNames[k]!, phases[k] ?? 0 );
		}
		const message: FPhysicsToGameLogicMessage = {
			state: EPhysState.Step,
			epoch: physicsEpoch,
			step: result.step,
			renderVersion: result.renderVersion,
			bodyCount: result.bodyCount,
			bodies: result.bodies,
			characterCount: result.characterCount,
			characters: result.characters,
			overlaps: result.overlaps,
			buffers: null,
		};
		const transfer: Transferable[] = [result.bodies, result.characters];

		if ( result.sdfState !== undefined ) {
			// Keep the world's sample arrays: postMessage clones this bounded
			// state, unlike the recyclable body and character buffers.
			message.sdfState = result.sdfState;
		}
		message.buffers = TakeReturning( transfer );

		if ( result.overlaps ) {
			transfer.push( result.overlaps.buffer );
		}
		Post( message, transfer );
	} catch ( error ) {
		renderSnapshots?.Fail();
		CSLogger.LogException(
			error,
			"[PhysicsWorker] step failed - stopping the simulation:",
		);
		SetRunning( false );
	}
}

function SetRunning( next: boolean ): void {
	requestedRunning = next;
	running = next;
	if ( loopHandle !== null ) {
		clearInterval( loopHandle );
		loopHandle = null;
	}
	if ( running ) {
		lastTickTime = performance.now();
		accumulator = 0;
		// Wake up a bit more often than the step rate so a late timer doesn't
		// cost a whole step.
		loopHandle = setInterval( Tick, FMath.Max( 4, fixedTimestepMs / 2 ) );
	}
}

function HandleGameLogicMessage( message: FGameLogicToPhysicsMessage ): void {
	if ( failed ) {
		return;
	} // no simulation this session: don't pile up commands nobody will ever run
	if ( !world ) {
		pendingMessages.push( message );
		return;
	}
	const begin = perf.Begin();
	world.ApplyBatch(
		message.commands,
		message.length,
		message.objects,
		Reply,
	);
	if ( message.recycle ) {
		returning.push( message.commands.buffer );
	}
	if ( message.buffers ) {
		world.ReturnBuffers( message.buffers );
	}
	if ( message.answers ) {
		world.ReturnAnswerBuffers( message.answers );
	}
	perf.End( "commands", begin );
}

function InitializeWorld(
	message: FMainToPhysicsMessage & { type: EPhysicsMsg.Init; },
): void {
	requestedRunning = true;
	gameLogicPort = message.gameLogicPort;
	physicsEpoch = 0;
	renderSnapshots = message.renderPort
		? new CSPhysicsSnapshotSender(
			message.renderPort, message.renderCopiesBuffers ?? false,
		) : null;
	fixedTimestepMs = message.fixedTimestepMs;
	gameLogicPort.onmessage = (
		event: MessageEvent<FGameLogicToPhysicsMessage>,
	) => HandleGameLogicMessage( event.data );

	sdfPort = message.sdfPort ?? null;

	if ( sdfPort ) {
		sdfPort.onmessage = ( event: MessageEvent<FSdfToPhysics> ) => {
			if ( world ) {
				const begin = perf.Begin();
				world.HandleSdf( event.data );
				perf.End( "sdf", begin );
				SendSdfTaken( world );
				return;
			}
			if ( !failed ) {
				pendingSdf.push( event.data );
				return;
			}
			// no physics: the SDF worker never waits for it
			if ( event.data.Type === "chunks" ) {
				sdfPort?.postMessage(
					{
						Type: "taken",
						Epoch: event.data.Epoch,
					} satisfies FPhysicsToSdf,
				);
			}
		};
	}

	const watchdog = setTimeout(
		() => CSLogger.LogError(
			"[PhysicsWorker] PhysicsBridge still not loaded after 15 s - "
				+ "dotnet.create() is hanging.",
		),
		15_000,
	);

	LoadBridge()
		.then( ( bridge ) => {
			clearTimeout( watchdog );
			world = new CSPhysicsWorldBridge( bridge, renderSnapshots !== null );
			// a recreated world (a scene load) gets the SDF chunks again
			world.OnSdfReset = () => {
				sdfPort?.postMessage( { Type: "reset" } );
				physicsEpoch++;
				renderSnapshots?.Reset( physicsEpoch );
			};
			world.CreateWorld( message.settings );
			for ( const queued of pendingSdf.splice( 0 ) ) {
				world.HandleSdf( queued );
			}
			SendSdfTaken( world );

			Post( { state: EPhysState.Ready } );

			const queued = pendingMessages;
			pendingMessages = [];
			for ( const queuedMessage of queued ) {
				HandleGameLogicMessage( queuedMessage );
			}

			SetRunning( requestedRunning );
		} )
		.catch( ( error ) => {
			clearTimeout( watchdog );
			// Deliberately non-fatal: lets render/game-logic/audio/ui keep
			// working (e.g. for pure-visual iteration) before the physics wasm
			// has been built even once. See PhysicsWasmLoader.ts.
			CSLogger.LogException(
				error,
				"[PhysicsWorker] failed to load PhysicsBridge wasm module - "
					+ "physics is disabled this session.",
			);
			failed = true;
			renderSnapshots?.Fail();
			pendingMessages = [];
			pendingSdf = [];
			// Tell GameLogic right away, so it neither waits for a "ready" that
			// will never come nor for sync acks.
			Post(
				{
					state: EPhysState.Failed,
					message: error instanceof Error
						? error.message
						: String( error ),
				},
			);
		} );
}

// IMPORTANT: use addEventListener, NOT `self.onmessage = ...`. .NET's dotnet.js
// loader checks `globalThis.onmessage` at import time: if the worker already
// has an onmessage handler it is classified as a plain web worker, the runtime
// skips resolving its core-asset promise, and `dotnet.create()` then never
// resolves *or* rejects (a silent hang).
self.addEventListener(
	"message",
	( event: MessageEvent<FMainToPhysicsMessage> ) => {
		const message = event.data;

		if ( message.type === EPhysicsMsg.Init ) {
			InitializeWorld( message );
		} else if ( message.type === EPhysicsMsg.SetRunning ) {
			SetRunning( message.running );
			if ( !message.running && message.pauseToken !== undefined
				&& gameLogicPort !== null ) {
				Post( { state: EPhysState.Paused, token: message.pauseToken } );
			}
		}
	},
);
