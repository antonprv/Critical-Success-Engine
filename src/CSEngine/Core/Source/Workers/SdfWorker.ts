// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CreateMeshWorker,
	CSSdfWorkerHost,
	type FPhysicsToSdf,
	type FRenderToSdf,
	type FToSdfWorker,
} from "@cse/sdf";
import { CSLogger } from "../Logging/Logger";
import { AttachDiagnostics } from "../Engine/Diagnostics/DiagnosticsAgent";
import type { FMainToSdfMessage } from "./Protocol/SdfWorkerProtocol";
import { ESdfMsg } from "./Common/CommonEnums";

/**
 * The SDF world's own worker (CSSdfWorkerHost does the work): GameLogic's
 * edits and questions come in on one port, chunks go out to the render and
 * physics workers on theirs, and a pool of mesh workers it starts meshes
 * them. Nothing heavy waits in GameLogic, where the scripts run.
 */
CSLogger.SetupAutoFlush();
// the console's link (memory, the profiler)
AttachDiagnostics( "Sdf" );

self.onmessage = ( event: MessageEvent<FMainToSdfMessage> ) => {
	const message = event.data;

	// only the page's Init: other messages (the console's diagnostics port) are
	// not this handler's
	if ( message.type !== ESdfMsg.Init ) {
		return;
	}
	const { gameLogicPort, renderPort, physicsPort, baseUrl } = message;
	// (physics in another process: chunks copied, not transferred)
	const toPhysics = message.physicsRemote
		? () => []
		: ( transfer: Transferable[] ) => transfer;
	const host = new CSSdfWorkerHost( {
		ToGameLogic: ( reply ) => gameLogicPort.postMessage( reply ),
		ToRender: ( chunks, transfer ) => renderPort.postMessage(
			chunks,
			transfer,
		),
		ToPhysics: ( chunks, transfer ) => physicsPort.postMessage(
			chunks,
			toPhysics( transfer ),
		),
	}, {
		Spawn: CreateMeshWorker,
		Fetch: async ( url ) => {
			const response = await fetch( new URL( url, baseUrl ) );

			if ( !response.ok ) {
				throw new Error( `${ url }: HTTP ${ response.status }` );
			}
			return response.arrayBuffer();
		},
	} );

	gameLogicPort.onmessage = ( e: MessageEvent<FToSdfWorker> ) => {
		host.HandleGameLogic( e.data ).catch(
			( error ) => CSLogger.LogException( error, "[SdfWorker]" ),
		);
	};
	physicsPort.onmessage = ( e: MessageEvent<FPhysicsToSdf> ) => (
		host.HandlePhysics( e.data )
	);
	renderPort.onmessage = ( e: MessageEvent<FRenderToSdf> ) => (
		host.HandleRender( e.data )
	);
};
