// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EAudioMsg, ESoundAction, ESoundType } from "../Common/CommonEnums";

export type MainToAudioMessage = {
	type: EAudioMsg.Init;
	gameLogicPort: MessagePort;
};

/**
 * "pcm": AudioBank decoded the sound in the worker. "encoded": the main thread
 * has to decode it once.
 */
export type ResolvedSound =
	| { kind: ESoundType.Pcm; sampleRate: number; channels: Float32Array[]; }
	| { kind: ESoundType.Encoded; data: ArrayBuffer; };

/**
 * AudioWorker -> main: a sound to play. Its buffers are transferred; AudioBank
 * keeps its own copy.
 */
export type AudioToMainMessage = {
	action: ESoundAction.PlaySound;
	soundId: string;
	position?: [number, number, number] | undefined;
	sound: ResolvedSound;
};
