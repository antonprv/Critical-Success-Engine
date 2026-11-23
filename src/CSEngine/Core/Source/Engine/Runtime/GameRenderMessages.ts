// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { RenderMsg } from "../../Workers/Common/CommonEnums";
import type { RenderToGameLogicMessage } from "../../Workers/Protocol/RenderGameLogicProtocol";
import type { RenderService } from "../Services/RenderService";
import type { GameFrameLoop } from "./GameFrameLoop";
import type { GameRenderFrames } from "./GameRenderFrames";
import type { GameStartup } from "./GameStartup";

export function DispatchGameRenderMessage(
	message: RenderToGameLogicMessage,
	startup: Pick<GameStartup, "RenderReady">,
	render: Pick<RenderService, "ReturnPhysicsBindingBuffers" | "AcknowledgeSync">,
	renderFrames: Pick<GameRenderFrames, "ReturnFrameBuffer">,
	frameLoop: Pick<GameFrameLoop, "OnFrameRequest">,
): void {
	switch ( message.type ) {
		case RenderMsg.Ready:
			startup.RenderReady();
			break;
		case RenderMsg.FrameRequest:
			if ( message.physicsBindingBuffers ) {
				render.ReturnPhysicsBindingBuffers(
					message.physicsBindingBuffers,
				);
			}
			for ( const buffer of message.buffers ?? [] ) {
				renderFrames.ReturnFrameBuffer( buffer );
			}
			frameLoop.OnFrameRequest(
				message.frameId, message.physicsEpoch,
			);
			break;
		case RenderMsg.SyncAck:
			render.AcknowledgeSync( message.token );
			break;
		case RenderMsg.AssetLoaded:
			break;
	}
}
