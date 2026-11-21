// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	PhysicsWorldSettingsDescriptor,
} from "./PhysicsGameLogicProtocol";
import type { PhysicsMsg } from "../Common/CommonEnums";

export type MainToPhysicsMessage =
	| {
		type: PhysicsMsg.Init;
		gameLogicPort: MessagePort;
		/** Optional direct snapshot channel (diagnostic bring-up). */
		renderPort?: MessagePort;
		renderCopiesBuffers?: boolean;
		/** The SDF worker's chunks (SdfToPhysics), if there is one. */
		sdfPort?: MessagePort;
		settings: PhysicsWorldSettingsDescriptor;
		fixedTimestepMs: number;
	}
	/** After Init, a stop token is acknowledged on the game-logic port. */
	| { type: PhysicsMsg.SetRunning; running: boolean; pauseToken?: number; };
