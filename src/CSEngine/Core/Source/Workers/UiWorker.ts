// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BatchBuffers } from "@cse/datastream";
import { Logger } from "../Logging/Logger";
import { AttachDiagnostics } from "../Engine/Diagnostics/DiagnosticsAgent";
import { UiController } from "./Ui/UiController";
import type {
	ChannelMessage,
	GameLogicToUiMessage,
	MainToUiMessage,
	UiToGameLogicMessage,
	UiToMainMessage,
} from "./Protocol/UiProtocol";
import { EUiMsg } from "./Common/CommonEnums";
import { WorkerScope } from "./Common/WorkerScope";

// Own static buffer per realm - App.ts's timer doesn't flush this one.
Logger.SetupAutoFlush();
// the console's link (memory, the profiler)
AttachDiagnostics( "Ui" );

const mainThread = WorkerScope();

let controller: UiController | null = null;

function Moved( message: { type: EUiMsg; } ): ArrayBuffer[] {
	return message.type === EUiMsg.Channel
		? BatchBuffers( ( message as ChannelMessage ).batch )
		: [];
}

self.onmessage = ( event: MessageEvent<MainToUiMessage> ) => {
	const message = event.data;

	if ( message.type === EUiMsg.Init ) {
		const gameLogicPort = message.gameLogicPort;
		// a plugins' batch passed on: its buffers moved, not copied
		const created = new UiController(
			( m: UiToMainMessage ) => mainThread.postMessage( m, Moved( m ) ),
			( m: UiToGameLogicMessage ) => gameLogicPort.postMessage(
				m,
				Moved( m ),
			),
		);
		controller = created;
		gameLogicPort.onmessage = ( e: MessageEvent<GameLogicToUiMessage> ) => (
			created.OnGameLogicMessage( e.data )
		);
	} else {
		controller?.OnMainMessage( message );
	}
};
