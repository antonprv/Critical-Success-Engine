// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import type { SdfToRender } from "@cse/sdf";
import type { CsSdfRenderReceiver } from "@cse/sdf/csr";
import type { SdfRenderReceiver } from "@cse/sdf/render";
import { Part as SdfRenderPart } from "virtual:cse/part/SdfRender";
import { Part as CsRenderPart } from "virtual:cse/part/CsRender";
import { Logger } from "../Logging/Logger";
import { RenderMsg, RendOpType as RendOp } from "./Common/CommonEnums";
import { EntityMeshRegistry } from "./Render/EntityMeshRegistry";
import { RenderScene } from "./Render/RenderScene";
import type { WorkerRegistry, WorkerScene } from "./Render/WorkerRender";
import { ExposePerf } from "../Engine/Diagnostics/PerfProbe";
import type {
	CameraPose,
	GameLogicToRenderMessage,
	RenderToGameLogicMessage,
} from "./Protocol/RenderGameLogicProtocol";
import type { MainToRenderMessage } from "./Protocol/RenderProtocol";

// Own static buffer per realm - App.ts's timer doesn't flush this one.
Logger.SetupAutoFlush();

/**
 * The render worker owns the display clock: once per displayed frame it
 * requests a frame from GameLogic (at most MaxOutstanding unanswered, so a slow
 * GameLogic can't build a queue) and draws the latest one received.
 */
const MaxOutstanding = 2;

// Only for "resize", which may arrive before "init"; everything after init gets
// the scene and registry passed in.
let renderScene: WorkerScene | null = null;

/** The SDF world's chunks and dynamic edits, if there is an SDF worker. */
let sdfReceiver: SdfRenderReceiver | CsSdfRenderReceiver | null = null;

let nextFrameId = 1;
let outstanding = 0;
let pendingFrame: {
	buffer: ArrayBuffer;
	entityCount: number;
	camera: CameraPose | null;
} | null = null;

self.onmessage = ( event: MessageEvent<MainToRenderMessage> ) => {
	const message = event.data;

	switch ( message.type ) {
		case RenderMsg.Init:
			void Init( message ).catch( ( error: Error ) => Logger.LogError(
				`[RenderWorker] the renderer did not start: ${ error.message }`,
			) );
			break;
		case RenderMsg.Resize:
			renderScene?.Resize(
				message.width,
				message.height,
				message.devicePixelRatio,
			);
			break;
		case RenderMsg.SetInspectorVisible:
			// Inspector needs `document`, which a worker doesn't have -
			// intentionally a no-op (see RenderScene).
			break;
	}
};

type InitMessage = Extract<MainToRenderMessage, { type: RenderMsg.Init; }>;

/** The Babylon.js renderer, its entities and the SDF world's chunks. */
function Babylon( message: InitMessage ): {
	Scene: WorkerScene;
	Registry: WorkerRegistry;
} {
	const scene = new RenderScene(
		message.canvas,
		message.width,
		message.height,
		message.devicePixelRatio,
		RenderScene.WebGl( message.antialias === "msaa" ),
	);

	if ( ( message.antialias ?? "fxaa" ) === "fxaa" ) {
		scene.UseFxaa();
	}
	const registry = new EntityMeshRegistry( scene.Scene, scene.AssetLoader );

	// the SDF world's chunks (a build with the Sdf module has its port)
	if ( message.sdfPort && SdfRenderPart ) {
		const sdf = new SdfRenderPart.Receiver( scene.Scene, {
			Shadows: message.shadows ?? true,
			Occlusion: message.sdfOcclusion ?? true,
		} );

		message.sdfPort.onmessage = ( e: MessageEvent<SdfToRender> ) => {
			if ( sdf.Handle( e.data ) ) {
				scene.Wake();
			}
		};
		sdfReceiver = sdf;
	}
	return { Scene: scene, Registry: registry };
}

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
			if ( sdf.Handle( e.data ) ) {
				csr.Scene.Wake();
			}
		};
		sdfReceiver = sdf;
	}
	return csr;
}

async function Init( message: InitMessage ): Promise<void> {
	// CSRender, when the page asks for it and the build has it
	const { Scene: scene, Registry: registry } = message.renderer === "csr"
		&& CsRenderPart
		? await Csr( message, CsRenderPart )
		: Babylon( message );

	if ( message.uncapped ) {
		scene.Uncap();
	}
	renderScene = scene;
	const gameLogicPort = message.gameLogicPort;
	const Post = ( reply: RenderToGameLogicMessage ): void => (
		gameLogicPort.postMessage( reply )
	);

	registry.OnGltfLoaded = ( entityId ) => Post(
		{ type: RenderMsg.AssetLoaded, entityId },
	);
	gameLogicPort.onmessage = ( e: MessageEvent<GameLogicToRenderMessage> ) => {
		HandleGameLogicMessage( e.data, scene, registry, Post );
		// something new to draw (uncapped, the loop sleeps until then)
		scene.Wake();
	};

	scene.RunRenderLoop( () => BeforeRender( scene, registry, Post ) );
	ExposePerf( "Render", scene.Perf, () => scene.GpuInfo );
	Post( { type: RenderMsg.Ready } );
}

/**
 * Applies the newest game state (true when there was one) and asks for more.
 */
function BeforeRender(
	scene: WorkerScene,
	registry: WorkerRegistry,
	Post: ( message: RenderToGameLogicMessage ) => void,
): boolean {
	const fresh = pendingFrame !== null;

	if ( pendingFrame ) {
		registry.ApplyTransformBatch(
			pendingFrame.buffer,
			pendingFrame.entityCount,
		);
		if ( pendingFrame.camera ) {
			scene.PoseCamera( pendingFrame.camera );
		}
		pendingFrame = null;
	}

	if ( outstanding < MaxOutstanding ) {
		outstanding++;
		Post(
			{
				type: RenderMsg.FrameRequest,
				frameId: nextFrameId++,
				time: performance.now(),
			},
		);
	}
	return fresh;
}

function HandleGameLogicMessage(
	message: GameLogicToRenderMessage,
	renderScene: WorkerScene,
	registry: WorkerRegistry,
	Post: ( message: RenderToGameLogicMessage ) => void,
): void {

	switch ( message.operation ) {
		case RendOp.SpawnEntity:
			registry.Spawn(
				message.entityId,
				message.mesh,
				message.transform,
				message.color,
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
			registry.Clear();
			pendingFrame = null;
			break;
		case RendOp.Frame:
			outstanding = FMath.Max( 0, outstanding - 1 );
			// at once, not with the frame drawn: a newer frame may replace
			// this one, and it carries the edits only if they changed again
			if ( message.sdfDynamic ) {
				sdfReceiver?.SetDynamic( message.sdfDynamic );
			}
			// Latest frame wins: an older one that was never drawn is simply
			// superseded.
			pendingFrame = {
				buffer: message.buffer,
				entityCount: message.entityCount,
				camera: message.camera,
			};
			break;
		case RendOp.Sync:
			Post( { type: RenderMsg.SyncAck, token: message.token } );
			break;
	}
}
