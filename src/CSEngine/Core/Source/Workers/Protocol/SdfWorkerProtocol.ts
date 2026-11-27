// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ESdfMsg } from "../Common/CommonEnums";

/**
 * main -> SdfWorker: its three ports. GameLogic sends it the game's edits
 * and questions; it sends chunks straight to the render and physics workers
 * (the messages themselves: @cse/sdf's SdfProtocol).
 */
export type FMainToSdfMessage = {
	type: ESdfMsg.Init;
	gameLogicPort: MessagePort;
	renderPort: MessagePort;
	physicsPort: MessagePort;
	/**
	 * The physics runs in another process (the desktop's native physics):
	 * what goes to it is copied, not transferred - Electron's ports between a
	 * page's worker and a utility process don't carry transferred buffers.
	 */
	physicsRemote?: boolean;
	/** Where the game's files are: a scene's baked SDF base by URL. */
	baseUrl: string;
};

/** @deprecated Use FMainToSdfMessage. */
export type { FMainToSdfMessage as MainToSdfMessage };
