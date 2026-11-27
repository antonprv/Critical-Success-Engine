// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type {
	FPhysicsWorldSettingsDescriptor,
} from "./PhysicsGameLogicProtocol";
import type { EPhysicsMsg } from "../Common/CommonEnums";

export type FMainToPhysicsMessage =
	| {
		type: EPhysicsMsg.Init;
		gameLogicPort: MessagePort;
		/** Optional direct snapshot channel (diagnostic bring-up). */
		renderPort?: MessagePort;
		renderCopiesBuffers?: boolean;
		/** The SDF worker's chunks (SdfToPhysics), if there is one. */
		sdfPort?: MessagePort;
		settings: FPhysicsWorldSettingsDescriptor;
		fixedTimestepMs: number;
	}
	/** After Init, a stop token is acknowledged on the game-logic port. */
	| { type: EPhysicsMsg.SetRunning; running: boolean; pauseToken?: number; };

/** @deprecated Use FMainToPhysicsMessage. */
export type { FMainToPhysicsMessage as MainToPhysicsMessage };
