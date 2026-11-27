// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { threadId, type MessagePort } from "node:worker_threads";
import { Ent } from "../Source/Engine/Core/EntityManifest";
import { SceneRegistry } from "../Source/Engine/Scenes/SceneRegistry";
import type { FMainToGameLogicMessage } from
	"../Source/Workers/Protocol/GameLogicProtocol";
import { Harness } from "./Harness";

/**
 * Real CSGameLogicRuntime on this worker thread. CaptureAuthoredPoses is
 * the message the GameLogicWorker shell forwards to HandleMainMessage.
 */
export async function start( port: MessagePort ): Promise<void> {
	const harness = new Harness( new SceneRegistry().Register( {
		id: "axes",
		name: "axes",
		description: "",
		entities: [
			Ent( "Lamp", [], { position: [2, 3, -4] } ),
			Ent( "Box", [], { localEntityId: "box" } ),
		],
	} ) );

	await harness.BootToScene();
	port.on( "message", ( message: unknown ) => {
		if ( !message || typeof message !== "object" ) {
			return;
		}
		if ( "kind" in message ) {
			const name = ( message as { name?: unknown; } ).name;
			const kind = ( message as { kind?: unknown; } ).kind;

			if ( kind === "destroy" && typeof name === "string" ) {
				const entity = harness.runtime.Context.World
					.FindByName( name );

				entity?.Destroy();
				port.postMessage( {
					kind: "destroyed", found: Boolean( entity ),
				} );
			}
			return;
		}
		harness.runtime.HandleMainMessage(
			message as FMainToGameLogicMessage,
		);
	} );
	port.postMessage( {
		kind: "ready", threadId, pid: process.pid,
	} );
}
