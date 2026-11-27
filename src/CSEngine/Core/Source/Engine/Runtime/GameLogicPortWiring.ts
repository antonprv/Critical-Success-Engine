// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BatchBuffers } from "@cse/datastream";
import { EUiMsg } from "../../Workers/Common/CommonEnums";
import type { PhysicsToGameLogicMessage } from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import type { RenderToGameLogicMessage } from "../../Workers/Protocol/RenderGameLogicProtocol";
import type { FUiToGameLogicMessage } from "../../Workers/Protocol/UiProtocol";
import type { ChannelHub } from "../Core/Channels";
import type { GameLogicPorts } from "./GameLogicRuntime";

interface PortHandlers {
	Render( message: RenderToGameLogicMessage ): void;
	Physics( message: PhysicsToGameLogicMessage ): void;
	Ui( message: FUiToGameLogicMessage ): void;
}

/** Connects worker ports and sends channel batches with their transfer list. */
export function WireGameLogicPorts(
	ports: Pick<GameLogicPorts, "render" | "physics" | "ui">,
	channels: ChannelHub, handlers: PortHandlers,
): void {
	ports.render.onmessage = (
		e: MessageEvent<RenderToGameLogicMessage>,
	) => handlers.Render( e.data );
	if ( ports.physics ) {
		ports.physics.onmessage = (
			e: MessageEvent<PhysicsToGameLogicMessage>,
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
