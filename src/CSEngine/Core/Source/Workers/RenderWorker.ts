// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { SdfToRender } from "@cse/sdf";
import type { CsSdfRenderReceiver } from "@cse/sdf/csr";
import { Part as SdfRenderPart } from "virtual:cse/part/SdfRender";
import { Part as CsRenderPart } from "virtual:cse/part/CsRender";
import { Logger } from "../Logging/Logger";
import { RenderMsg, RendOpType as RendOp } from "./Common/CommonEnums";
import type { WorkerRegistry, WorkerScene } from "./Render/WorkerRender";
import { PhysicsSnapshotWindow } from "./Render/PhysicsSnapshotWindow";
import { FifoRenderDriver } from "./Render/FifoRenderDriver";
import { PhysicsSnapshotLeaseLimit } from "./Protocol/PhysicsRenderProtocol";
import { ExposePerf } from "../Engine/Diagnostics/PerfProbe";
import { Trace } from "../Engine/Diagnostics/Trace";
import { AttachDiagnostics } from "../Engine/Diagnostics/DiagnosticsAgent";
import type {
	CameraPose,
	GameLogicToRenderMessage,
	RenderToGameLogicMessage,
} from "./Protocol/RenderGameLogicProtocol";
import type { MainToRenderMessage } from "./Protocol/RenderProtocol";
import {
	CAMERA_STRIDE,
	TRANSFORM_STRIDE,
} from "./Protocol/TransformProtocol";

// Own static buffer per realm - App.ts's timer doesn't flush this one.
Logger.SetupAutoFlush();

/** The console's link (stat overlays, the profiler); its frame limits. */
const diagnostics = AttachDiagnostics( "Render" );
const frameLimit = { VSync: true, MaxFps: 0 };

/**
 * The render worker owns the display clock: once per displayed frame it
 * requests a frame from GameLogic (at most MaxOutstanding unanswered, so a slow
 * GameLogic can't build a queue) and draws the latest one received.
 */
const MaxOutstanding = PhysicsSnapshotLeaseLimit;

// Only for "resize", which may arrive before "init"; everything after init gets
// the scene and registry passed in.
let renderScene: WorkerScene | null = null;

/** Opt-in protocol frontend and ordered backend CPU stages. */
let fifo: FifoRenderDriver | null = null;

function Backend( run: () => void ): void {
	if ( fifo ) {
		fifo.External( run );
	} else {
		run();
	}
}

/** The SDF world's chunks and dynamic edits, if there is an SDF worker. */
let sdfReceiver: CsSdfRenderReceiver | null = null;

let nextFrameId = 1;
let outstanding = 0;
let receivedFrameId = 0;

/** Experimental lead: replied states remain charged until render submits. */
let boundedLead = false;
let frameLead = 0;
let pendingStates = 0;
/**
 * Whether a frame came since the last draw, and its camera: the poses are
 * applied as each frame comes (a frame carries only the poses that changed,
 * so one replaced unseen would lose them).
 */
let freshFrame = false;
let pendingCamera: CameraPose | null = null;

/** Latest frame's sampling time, including frames with only a camera. */
let renderStep = 0;

/** The newest frame's camera, copied out of its buffer (one object, kept). */
const frameCamera: CameraPose = { transform: [ 0, 0, 0, 0, 0, 0, 1 ], fov: 1 };

/**
 * A frame's camera, after its poses (CAMERA_STRIDE doubles): into frameCamera,
 * or null when the frame has none.
 */
function ReadCamera(
	frame: Float64Array,
	entityCount: number,
): CameraPose | null {
	const at = entityCount * TRANSFORM_STRIDE;

	if ( frame.length < at + CAMERA_STRIDE || frame[at] !== 1 ) {
		return null;
	}
	for ( let k = 0; k < 7; k++ ) {
		frameCamera.transform[k] = frame[at + 1 + k]!;
	}
	frameCamera.fov = frame[at + 8]!;
	return frameCamera;
}

/** Frames' pose buffers applied, going back to the game logic for reuse. */
let returning: ArrayBuffer[] = [];

let returningBindings: ArrayBuffer[] = [];

self.onmessage = ( event: MessageEvent<MainToRenderMessage> ) => {
	const message = event.data;

	switch ( message.type ) {
		case RenderMsg.Init:
			void Init( message ).catch( ( error: Error ) => Logger.LogError(
				`[RenderWorker] the renderer did not start: ${ error.message }`,
			) );
			break;
		case RenderMsg.Resize:
			Backend( () => renderScene?.Resize(
				message.width,
				message.height,
				message.devicePixelRatio,
			) );
			break;
		case RenderMsg.SetInspectorVisible:
			// an inspector needs `document`, which a worker doesn't have
			break;
	}
};

type InitMessage = Extract<MainToRenderMessage, { type: RenderMsg.Init; }>;

/** CSRender, its entities and the SDF world's chunks. */
async function Csr(
	message: InitMessage,
	part: NonNullable<typeof CsRenderPart>,
): Promise<{ Scene: WorkerScene; Registry: WorkerRegistry; }> {
	const csr = await part.Create( message );

	// the SDF world's chunks (a build with the Sdf module has its port)
	if ( message.sdfPort && SdfRenderPart ) {
		const { CsSdfRenderReceiver } = await SdfRenderPart.Csr();
		const sdf = new CsSdfRenderReceiver( csr.Scene.Csr, {
			Shadows: message.shadows ?? true,
			Occlusion: message.sdfOcclusion ?? true,
		} );

		message.sdfPort.onmessage = ( e: MessageEvent<SdfToRender> ) => {
			Backend( () => {
				if ( sdf.Handle( e.data ) ) {
					csr.Scene.Wake();
				}
			} );
		};
		sdfReceiver = sdf;
	}
	return csr;
}

async function Init( message: InitMessage ): Promise<void> {
	const useFifo = message.uncapped === true
		&& message.uncappedPacing === "fork-fifo";

	if ( useFifo && message.physicsPort ) {
		throw new Error(
			"fork-fifo does not support direct physics snapshots",
		);
	}
	boundedLead = message.uncapped === true
		&& ( message.uncappedPacing === "pipeline"
			|| message.uncappedPacing === "pipeline-rhi"
			|| message.uncappedPacing === "pipeline-batch" );
	// CSRender: every build has it (ProjectPlugin's modules)
	if ( !CsRenderPart ) {
		throw new Error( "the build has no renderer (the CSRender module)" );
	}
	const { Scene: scene, Registry: registry } = await Csr(
		message,
		CsRenderPart,
	);

	const pacing = message.uncappedPacing ?? "fork-sync";

	scene.RememberPacing( pacing );
	if ( message.uncapped ) {
		scene.Uncap( pacing );
	}
	renderScene = scene;
	const snapshots = message.physicsPort
		? new PhysicsSnapshotWindow( message.physicsPort ) : null;
	const gameLogicPort = message.gameLogicPort;
	const Post = (
		reply: RenderToGameLogicMessage,
		transfer: Transferable[] = [],
	): void => gameLogicPort.postMessage( reply, transfer );

	registry.OnGltfLoaded = ( entityId ) => Post(
		{ type: RenderMsg.AssetLoaded, entityId },
	);
	if ( useFifo ) {
		const turns = new MessageChannel();
		let next: ( () => void ) | null = null;

		turns.port1.onmessage = () => {
			const run = next!;

			next = null;
			run();
		};
		fifo = new FifoRenderDriver( {
			Schedule: ( run ) => {
				next = run;
				turns.port2.postMessage( null );
			},
			Request: ( frameId ) => {
				outstanding++;
				PostFrameRequest( frameId, Post, null );
			},
			Apply: ( packet ) => {
				HandleGameLogicMessage( packet, scene, registry, Post, null );
				if ( pendingCamera ) {
					scene.PoseCamera( pendingCamera );
					pendingCamera = null;
				}
				freshFrame = false;
				if ( packet.operation === RendOp.Frame && Trace.Recording ) {
					Trace.Counter(
						packet.loading ? "fifo.loadingFrame" : "frame.selected",
						packet.frameId,
					);
				}
			},
			Wake: () => scene.Wake(),
			Drawn: ( frameId ) => {
				if ( Trace.Recording ) {
					Trace.Counter( "frame.submitted", frameId );
				}
			},
		} );
		registry.Dispatch = ( run ) => fifo!.External( run );
	}
	gameLogicPort.onmessage = ( e: MessageEvent<GameLogicToRenderMessage> ) => {
		if ( fifo ) {
			fifo.Receive( e.data );
			if ( e.data.operation === RendOp.Frame ) {
				FrameReceived( e.data.frameId );
			}
		} else {
			HandleGameLogicMessage( e.data, scene, registry, Post, snapshots );
			// something new to draw (uncapped, the loop sleeps until then)
			scene.Wake();
		}
	};

	if ( fifo ) {
		const driver = fifo;

		scene.RunRenderLoop( () => driver.Prepare(), () => driver.After(),
			() => driver.Service() );
		driver.Start();
	} else {
		scene.RunRenderLoop( () => BeforeRender( scene, Post, snapshots ),
			boundedLead ? () => {
				frameLead -= pendingStates;
				pendingStates = 0;
				if ( Trace.Recording ) {
					Trace.Counter( "frame.submitted", receivedFrameId );
					Trace.Counter( "frame.lead", frameLead );
				}
			} : undefined );
	}
	ExposePerf( "Render", scene.Perf, () => ( {
		...scene.GpuInfo, ...registry.PhysicsPoseResources,
		...( boundedLead ? { frameLead, pendingStates } : {} ),
		...fifo?.Counters,
		...snapshots?.Resources,
	} ) );
	frameLimit.VSync = !message.uncapped;
	diagnostics.Options.Perf = scene.Perf;
	diagnostics.Options.Gauges = () => ( {
		...scene.Resources,
		...registry.PhysicsPoseResources,
		"Frame.renderStep": renderStep,
		...fifo?.Counters,
		...snapshots?.Resources,
	} );
	diagnostics.Options.Set = ( name, value ) => Backend( () => {
		if ( name === "r.VSync" ) {
			frameLimit.VSync = value !== "0";
		}
		else if ( name === "t.MaxFPS" ) {
			frameLimit.MaxFps = Number( value ) || 0;
		}
		else if ( name === "r.GpuTime" ) {
			scene.MeasureGpu( value !== "0" );
			return;
		}
		else {
			return;
		}
		scene.SetFrameLimit( frameLimit.VSync, frameLimit.MaxFps );
	} );
	Post( { type: RenderMsg.Ready } );
}

/**
 * Applies the newest game state (true when there was one) and asks for more.
 */
function BeforeRender(
	scene: WorkerScene,
	Post: (
		message: RenderToGameLogicMessage,
		transfer?: Transferable[],
	) => void,
	snapshots: PhysicsSnapshotWindow | null,
): boolean {
	const fresh = freshFrame;

	if ( pendingCamera ) {
		scene.PoseCamera( pendingCamera );
	}
	freshFrame = false;
	pendingCamera = null;
	if ( Trace.Recording && fresh ) {
		Trace.Counter( "frame.selected", receivedFrameId );
	}
	// One unanswered request while presents are display-synced: the next
	// world tick starts only after this one has been answered, which is the
	// fork's one-frame game/render lag without a second tick during the wait.
	const admission = scene.GpuInfo["uncappedPacing"] === "fork-sync"
		? 1 : MaxOutstanding;

	Trace.SetWaiting( "frame.responses", outstanding >= admission );

	Trace.SetWaiting( "frame.pipelineLead", boundedLead && frameLead >= 2 );
	if ( outstanding < admission && ( !boundedLead || frameLead < 2 ) ) {
		outstanding++;
		if ( boundedLead ) {
			frameLead++;
		}
		PostFrameRequest( nextFrameId++, Post, snapshots );
	}
	return fresh;
}

function PostFrameRequest(
	frameId: number,
	Post: (
		message: RenderToGameLogicMessage,
		transfer?: Transferable[],
	) => void,
	snapshots: PhysicsSnapshotWindow | null,
): void {
	const buffers = returning;
	const lease = snapshots?.Retain( frameId );
	const request: RenderToGameLogicMessage = {
		type: RenderMsg.FrameRequest,
		frameId,
		time: performance.now(),
		buffers,
	};

	if ( lease ) {
		request.physicsEpoch = lease.Epoch;
		request.physicsFirstStep = lease.FirstStep;
		request.physicsLastStep = lease.LastStep;
	}
	let transfer = buffers;

	if ( returningBindings.length > 0 ) {
		request.physicsBindingBuffers = returningBindings;
		transfer = buffers.concat( returningBindings );
		returningBindings = [];
	}

	returning = [];
	if ( Trace.Recording ) {
		Trace.Counter( "frame.request", frameId, request.time );
		Trace.Counter( "frame.outstanding", outstanding, request.time );
		if ( boundedLead ) {
			Trace.Counter( "frame.lead", frameLead, request.time );
		}
	}
	Post( request, transfer );
}

function FrameReceived( frameId: number ): void {
	outstanding = FMath.Max( 0, outstanding - 1 );
	if ( Trace.Recording ) {
		const now = performance.now();

		Trace.Counter( "frame.received", frameId, now );
		Trace.Counter( "frame.outstanding", outstanding, now );
		Trace.SetWaiting( "frame.responses", false, now );
	}
}

function HandleGameLogicMessage(
	message: GameLogicToRenderMessage,
	renderScene: WorkerScene,
	registry: WorkerRegistry,
	Post: ( message: RenderToGameLogicMessage ) => void,
	snapshots: PhysicsSnapshotWindow | null,
): void {

	switch ( message.operation ) {
		case RendOp.SpawnEntity:
			registry.Spawn(
				message.entityId,
				message.mesh,
				message.transform,
				message.color,
				message.slot,
			);
			break;
		case RendOp.RemoveEntity:
			registry.Remove( message.entityId );
			break;
		case RendOp.SetVisible:
			registry.SetVisible( message.entityId, message.visible );
			break;
		case RendOp.SetColor:
			registry.SetColor( message.entityId, message.color );
			break;
		case RendOp.SetEnvironment:
			renderScene.SetClearColor( ...message.clearColor );
			break;
		case RendOp.ClearScene:
			if ( boundedLead ) {
				frameLead -= pendingStates;
				pendingStates = 0;
			}
			snapshots?.Clear();
			registry.Clear();
			renderStep = 0;
			receivedFrameId = 0;
			Trace.Mark( "frame.clear" );
			freshFrame = false;
			pendingCamera = null;
			break;
		case RendOp.Frame:
			if ( boundedLead ) {
				if ( message.loading ) {
					frameLead--;
				} else {
					pendingStates++;
				}
			}
			receivedFrameId = message.frameId;
			renderStep = message.renderStep;
			if ( !fifo ) {
				FrameReceived( message.frameId );
			}
			if ( message.physicsBindings ) {
				registry.BindPhysicsPoses(
					new Float64Array( message.physicsBindings.buffer ),
					message.physicsBindings.count,
				);
				returningBindings.push( message.physicsBindings.buffer );
			}
			// at once, not with the frame drawn: a newer frame may replace
			// this one, and it carries the edits only if they changed again
			if ( message.sdfDynamic ) {
				sdfReceiver?.SetDynamic( message.sdfDynamic );
			}
			// its poses at once (a newer frame has only what changed again),
			// the newest camera at the draw; the buffer goes back for reuse
			if ( message.buffer.byteLength > 0 ) {
				// one view of the frame: its poses, then its camera
				const frame = new Float64Array( message.buffer );

				if ( message.entityCount > 0 ) {
					registry.ApplyTransformBatch( frame, message.entityCount );
				}
				pendingCamera = ReadCamera( frame, message.entityCount )
					?? pendingCamera;
				returning.push( message.buffer );
			}
			if ( message.physicsEpoch !== undefined
				&& message.physicsRenderStep !== undefined ) {
				snapshots?.CheckTime(
					message.frameId, message.physicsEpoch,
					message.physicsRenderStep,
				);
			}
			if ( snapshots ) {
				registry.ApplyPhysicsPoses(
					snapshots, message.frameId, message.physicsEpoch ?? 0,
					message.renderStep, message.physicsRenderStep ?? NaN,
				);
			}
			snapshots?.Release( message.frameId );
			freshFrame = true;
			break;
		case RendOp.Sync:
			Post( { type: RenderMsg.SyncAck, token: message.token } );
			break;
	}
}
