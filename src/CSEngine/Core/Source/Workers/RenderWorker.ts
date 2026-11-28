// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { SdfToRender } from "@cse/sdf";
import type { CsSdfRenderReceiver } from "@cse/sdf/csr";
import { Part as SdfRenderPart } from "virtual:cse/part/SdfRender";
import { Part as CsRenderPart } from "virtual:cse/part/CsRender";
import { CSLogger } from "../Logging/Logger";
import { ERenderMsg, ERendOpType as RendOp } from "./Common/CommonEnums";
import type { IWorkerRegistry, IWorkerScene } from "./Render/WorkerRender";
import { CSPhysicsSnapshotWindow } from "./Render/PhysicsSnapshotWindow";
import { PhysicsSnapshotLeaseLimit } from "./Protocol/PhysicsRenderProtocol";
import { ExposePerf } from "../Engine/Diagnostics/PerfProbe";
import { Trace } from "../Engine/Diagnostics/Trace";
import { AttachDiagnostics } from "../Engine/Diagnostics/DiagnosticsAgent";
import { WriteBlenderPose } from "../Engine/Math/WorldBasis";
import type {
	FCameraPose,
	FGameLogicToRenderMessage,
	FRenderToGameLogicMessage,
} from "./Protocol/RenderGameLogicProtocol";
import type { FMainToRenderMessage } from "./Protocol/RenderProtocol";
import {
	CAMERA_STRIDE,
	TRANSFORM_STRIDE,
} from "./Protocol/TransformProtocol";

// Own static buffer per realm - App.ts's timer doesn't flush this one.
CSLogger.SetupAutoFlush();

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
let renderScene: IWorkerScene | null = null;

function Backend( run: () => void ): void {
	run();
}

/** The SDF world's chunks and dynamic edits, if there is an SDF worker. */
let sdfReceiver: CsSdfRenderReceiver | null = null;

let nextFrameId = 1;
let outstanding = 0;
let receivedFrameId = 0;
/**
 * Whether a frame came since the last draw, and its camera: the poses are
 * applied as each frame comes (a frame carries only the poses that changed,
 * so one replaced unseen would lose them).
 */
let freshFrame = false;
let pendingCamera: FCameraPose | null = null;

/** Latest frame's sampling time, including frames with only a camera. */
let renderStep = 0;

/** The newest frame's camera, copied out of its buffer (one object, kept). */
const frameCamera: FCameraPose = { transform: [ 0, 0, 0, 0, 0, 0, 1 ], fov: 1 };

/**
 * A frame's camera, after its poses (CAMERA_STRIDE doubles): into frameCamera,
 * or null when the frame has none.
 */
function ReadCamera(
	frame: Float64Array,
	entityCount: number,
	basis?: "blender",
): FCameraPose | null {
	const at = entityCount * TRANSFORM_STRIDE;

	if ( frame.length < at + CAMERA_STRIDE || frame[at] !== 1 ) {
		return null;
	}
	if ( basis !== "blender" ) {
		WriteBlenderPose( frame, at + 1, frameCamera.transform, 0 );
	} else {
		for ( let k = 0; k < 7; k++ ) {
			frameCamera.transform[k] = frame[at + 1 + k]!;
		}
	}
	frameCamera.fov = frame[at + 8]!;
	return frameCamera;
}

/** Frames' pose buffers applied, going back to the game logic for reuse. */
let returning: ArrayBuffer[] = [];

let returningBindings: ArrayBuffer[] = [];

self.onmessage = ( event: MessageEvent<FMainToRenderMessage> ) => {
	const message = event.data;

	switch ( message.type ) {
		case ERenderMsg.Init:
			void Init( message ).catch( ( error: Error ) => CSLogger.LogError(
				`[RenderWorker] the renderer did not start: ${ error.message }`,
			) );
			break;
		case ERenderMsg.Resize:
			Backend( () => renderScene?.Resize(
				message.width,
				message.height,
				message.devicePixelRatio,
			) );
			break;
		case ERenderMsg.SetInspectorVisible:
			// an inspector needs `document`, which a worker doesn't have
			break;
	}
};

type FRenderInitMessage = Extract<FMainToRenderMessage, { type: ERenderMsg.Init; }>;

/** CSRender, its entities and the SDF world's chunks. */
async function Csr(
	message: FRenderInitMessage,
	part: NonNullable<typeof CsRenderPart>,
): Promise<{ Scene: IWorkerScene; Registry: IWorkerRegistry; }> {
	const csr = await part.Create( message );

	// the SDF world's chunks (a build with the Sdf module has its port)
	if ( message.sdfPort && SdfRenderPart ) {
		const { CsSdfRenderReceiver } = await SdfRenderPart.Csr();
		const sdf = new CsSdfRenderReceiver( csr.Scene.Csr, {
			Basis: "blender",
			Shadows: message.shadows ?? true,
			Occlusion: message.sdfOcclusion ?? true,
			Compile: ( mesh ) => csr.Scene.Compile( mesh ),
			OnImpact: ( reply ) => message.sdfPort!.postMessage( reply ),
		} );

		message.sdfPort.onmessage = ( e: MessageEvent<SdfToRender> ) => {
			const data = e.data;

			// One chunk (or one other message) a task: the same cooperative
			// turns as the rest of the frame, not a burst beside them.
			if ( data.Type === "chunks" && data.Built.length > 1 ) {
				for ( const chunk of data.Built ) {
					csr.Scene.Post( () => {
						sdf.Handle( {
							Type: "chunks",
							Epoch: data.Epoch,
							Built: [ chunk ],
							Removed: [],
						} );
					} );
				}
				if ( data.Removed.length > 0 ) {
					csr.Scene.Post( () => {
						sdf.Handle( {
							Type: "chunks",
							Epoch: data.Epoch,
							Built: [],
							Removed: data.Removed,
						} );
					} );
				}
				return;
			}
			csr.Scene.Post( () => {
				sdf.Handle( data );
			} );
		};
		sdfReceiver = sdf;
	}
	return csr;
}

async function Init( message: FRenderInitMessage ): Promise<void> {
	// CSRender: every build has it (ProjectPlugin's modules)
	if ( !CsRenderPart ) {
		throw new Error( "the build has no renderer (the CSRender module)" );
	}
	const { Scene: scene, Registry: registry } = await Csr(
		message,
		CsRenderPart,
	);

	if ( message.uncapped ) {
		scene.Uncap();
	}
	renderScene = scene;
	const snapshots = message.physicsPort
		? new CSPhysicsSnapshotWindow( message.physicsPort ) : null;
	const gameLogicPort = message.gameLogicPort;
	const Post = (
		reply: FRenderToGameLogicMessage,
		transfer: Transferable[] = [],
	): void => gameLogicPort.postMessage( reply, transfer );

	registry.OnGltfLoaded = ( entityId ) => Post(
		{ type: ERenderMsg.AssetLoaded, entityId },
	);
	gameLogicPort.onmessage = ( e: MessageEvent<FGameLogicToRenderMessage> ) => {
		HandleGameLogicMessage( e.data, scene, registry, Post, snapshots );
		// something new to draw (uncapped, the loop sleeps until then)
		scene.Wake();
	};
	scene.RunRenderLoop( () => BeforeRender( scene, Post, snapshots ) );
	ExposePerf( "Render", scene.Perf, () => ( {
		...scene.GpuInfo, ...registry.PhysicsPoseResources,
		...snapshots?.Resources,
	} ) );
	frameLimit.VSync = !message.uncapped;
	diagnostics.Options.Perf = scene.Perf;
	diagnostics.Options.Gauges = () => ( {
		...scene.Resources,
		...registry.PhysicsPoseResources,
		"Frame.renderStep": renderStep,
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
	Post( { type: ERenderMsg.Ready } );
}

/**
 * Applies the newest game state (true when there was one) and asks for more.
 */
function BeforeRender(
	scene: IWorkerScene,
	Post: (
		message: FRenderToGameLogicMessage,
		transfer?: Transferable[],
	) => void,
	snapshots: CSPhysicsSnapshotWindow | null,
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
	// Uncapped: one unanswered request. The next world tick starts only
	// after this one has been answered.
	const admission = scene.GpuInfo["uncappedPacing"] === "uncapped"
		? 1 : MaxOutstanding;

	Trace.SetWaiting( "frame.responses", outstanding >= admission );
	if ( outstanding < admission ) {
		outstanding++;
		PostFrameRequest( nextFrameId++, Post, snapshots );
	}
	return fresh;
}

function PostFrameRequest(
	frameId: number,
	Post: (
		message: FRenderToGameLogicMessage,
		transfer?: Transferable[],
	) => void,
	snapshots: CSPhysicsSnapshotWindow | null,
): void {
	const buffers = returning;
	const lease = snapshots?.Retain( frameId );
	const request: FRenderToGameLogicMessage = {
		type: ERenderMsg.FrameRequest,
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
	message: FGameLogicToRenderMessage,
	renderScene: IWorkerScene,
	registry: IWorkerRegistry,
	Post: ( message: FRenderToGameLogicMessage ) => void,
	snapshots: CSPhysicsSnapshotWindow | null,
): void {

	switch ( message.operation ) {
		case RendOp.LoadModelCollision:
			void registry.LoadModelCollisionPoints( message.url ).then(
				points => Post( { type: ERenderMsg.ModelCollision,
					token: message.token, result: { points } } ),
				( error: unknown ) => Post( { type: ERenderMsg.ModelCollision,
					token: message.token, result: { error: String( error ) } } ),
			);
			break;
		case RendOp.SpawnEntity:
			if ( message.basis !== "blender" ) {
				WriteBlenderPose( message.transform, 0, message.transform, 0 );
			}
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
			renderScene.SetProbeLighting?.( message.probeLighting );
			break;
		case RendOp.ClearScene:
			renderScene.SetProbeLighting?.();
			snapshots?.Clear();
			registry.Clear();
			renderStep = 0;
			receivedFrameId = 0;
			Trace.Mark( "frame.clear" );
			freshFrame = false;
			pendingCamera = null;
			break;
		case RendOp.Frame:
			renderScene.SetLoading?.( message.loading === true );
			receivedFrameId = message.frameId;
			renderStep = message.renderStep;
			FrameReceived( message.frameId );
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
				sdfReceiver?.SetDynamic( message.sdfDynamic, message.basis );
			}
			// its poses at once (a newer frame has only what changed again),
			// the newest camera at the draw; the buffer goes back for reuse
			if ( message.buffer.byteLength > 0 ) {
				// one view of the frame: its poses, then its camera
				const frame = new Float64Array( message.buffer );

				if ( message.entityCount > 0 ) {
					if ( message.basis !== "blender" ) {
						for ( let i = 0; i < message.entityCount; i++ ) {
							const at = i * TRANSFORM_STRIDE + 1;
							WriteBlenderPose( frame, at, frame, at );
						}
					}
					registry.ApplyTransformBatch( frame, message.entityCount );
				}
				pendingCamera = ReadCamera( frame, message.entityCount, message.basis )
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
		case RendOp.Sync: {
			const ack = (): void => Post( {
				type: ERenderMsg.SyncAck,
				token: message.token,
			} );

			// The same compiler covers the SDF layers and actual scene meshes,
			// including instanced and shadow variants created by script
			// startup.
			if ( message.shaders ) {
				void ( sdfReceiver?.Ready() ?? Promise.resolve() )
					.then( () => renderScene.Warm() ).then( ack, ack );
			} else {
				ack();
			}
			break;
		}
	}
}
