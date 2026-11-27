// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BatchBuffers } from "@cse/datastream";
import { EUiMsg } from "../../Workers/Common/CommonEnums";
import type { FPhysicsToGameLogicMessage } from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import type { FRenderToGameLogicMessage } from "../../Workers/Protocol/RenderGameLogicProtocol";
import type { FUiToGameLogicMessage } from "../../Workers/Protocol/UiProtocol";
import type { CSChannelHub } from "../Core/Channels";
import type { FGameLogicPorts } from "./GameLogicRuntime";

interface IGameLogicPortHandlers {
	Render( message: FRenderToGameLogicMessage ): void;
	Physics( message: FPhysicsToGameLogicMessage ): void;
	Ui( message: FUiToGameLogicMessage ): void;
}

/** Connects worker ports and sends channel batches with their transfer list. */
export function WireGameLogicPorts(
	ports: Pick<FGameLogicPorts, "render" | "physics" | "ui">,
	channels: CSChannelHub, handlers: IGameLogicPortHandlers,
): void {
	ports.render.onmessage = (
		e: MessageEvent<FRenderToGameLogicMessage>,
	) => handlers.Render( e.data );
	if ( ports.physics ) {
		ports.physics.onmessage = (
			e: MessageEvent<FPhysicsToGameLogicMessage>,
		) => handlers.Physics( e.data );
	}
	ports.ui.onmessage = (
		e: MessageEvent<FUiToGameLogicMessage>,
	) => handlers.Ui( e.data );
	channels.ConnectBatched(
		( batch ) => ports.ui.postMessage(
			{ type: EUiMsg.Channel, batch }, BatchBuffers( batch ),
		),
	);
}
