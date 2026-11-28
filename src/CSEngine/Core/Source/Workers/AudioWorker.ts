// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CSLogger } from "../Logging/Logger";
import { AttachDiagnostics } from "../Engine/Diagnostics/DiagnosticsAgent";
import { CSAudioBank } from "./Audio/AudioBank";
import {
	EAudioMsg,
	ESoundAction,
	ESoundType as SoundKind,
} from "./Common/CommonEnums";
import type {
	FAudioToMainMessage,
	FMainToAudioMessage,
} from "./Protocol/AudioProtocol";
import type {
	FGameLogicToAudioMessage,
} from "./Protocol/GameLogicAudioProtocol";
import { WorkerScope } from "./Common/WorkerScope";

// No lazy construction needed - unlike a real-time AudioContext, AudioBank
// never touches audio output, so there's nothing here that depends on a user
// gesture.
const bank = new CSAudioBank();

const mainThread = WorkerScope();

// Own static buffer per realm - App.ts's timer doesn't flush this one.
CSLogger.SetupAutoFlush();
// the console's link (memory, the profiler)
AttachDiagnostics( "Audio" );

self.onmessage = ( event: MessageEvent<FMainToAudioMessage> ) => {
	const message = event.data;

	switch ( message.type ) {
		case EAudioMsg.Init:
			message.gameLogicPort.onmessage = (
				e: MessageEvent<FGameLogicToAudioMessage>,
			) => {
				if ( e.data.action === ESoundAction.PlaySound ) {
					void PlaySound( e.data.soundId, e.data.position );
				}
			};
			break;
	}
};

async function PlaySound(
	soundId: string,
	position?: [number, number, number],
): Promise<void> {
	const sound = await bank.Resolve( soundId );

	if ( !sound ) {
		return;
	}

	const message: FAudioToMainMessage = {
		action: ESoundAction.PlaySound,
		soundId,
		position,
		sound,
	};
	const transfer = sound.kind === SoundKind.Pcm
		? sound.channels.map( ( c ) => c.buffer )
		: [sound.data];
	mainThread.postMessage( message, transfer );
}
