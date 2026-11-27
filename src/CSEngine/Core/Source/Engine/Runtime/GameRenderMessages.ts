// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ERenderMsg } from "../../Workers/Common/CommonEnums";
import type { FRenderToGameLogicMessage } from "../../Workers/Protocol/RenderGameLogicProtocol";
import type { CSRenderService } from "../Services/RenderService";
import type { CSGameFrameLoop } from "./GameFrameLoop";
import type { CSGameRenderFrames } from "./GameRenderFrames";
import type { CSGameStartup } from "./GameStartup";

export function DispatchGameRenderMessage(
	message: FRenderToGameLogicMessage,
	startup: Pick<CSGameStartup, "RenderReady">,
	render: Pick<CSRenderService,
		"ReturnPhysicsBindingBuffers" | "AcknowledgeSync" | "AcknowledgeModelCollision"
	>,
	renderFrames: Pick<CSGameRenderFrames, "ReturnFrameBuffer">,
	frameLoop: Pick<CSGameFrameLoop, "OnFrameRequest">,
): void {
	switch ( message.type ) {
		case ERenderMsg.Ready:
			startup.RenderReady();
			break;
		case ERenderMsg.FrameRequest:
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
		case ERenderMsg.SyncAck:
			render.AcknowledgeSync( message.token );
			break;
		case ERenderMsg.ModelCollision:
			render.AcknowledgeModelCollision( message.token, message.result );
			break;
		case ERenderMsg.AssetLoaded:
			break;
	}
}
