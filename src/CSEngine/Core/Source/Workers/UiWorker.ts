// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { BatchBuffers } from "@cse/datastream";
import { CSLogger } from "../Logging/Logger";
import { AttachDiagnostics } from "../Engine/Diagnostics/DiagnosticsAgent";
import { CSUiController } from "./Ui/UiController";
import type {
	FChannelMessage,
	FGameLogicToUiMessage,
	FMainToUiMessage,
	FUiToGameLogicMessage,
	FUiToMainMessage,
} from "./Protocol/UiProtocol";
import { EUiMsg } from "./Common/CommonEnums";
import { WorkerScope } from "./Common/WorkerScope";

// Own static buffer per realm - App.ts's timer doesn't flush this one.
CSLogger.SetupAutoFlush();
// the console's link (memory, the profiler)
AttachDiagnostics( "Ui" );

const mainThread = WorkerScope();

let controller: CSUiController | null = null;

function Moved( message: { type: EUiMsg; } ): ArrayBuffer[] {
	return message.type === EUiMsg.Channel
		? BatchBuffers( ( message as FChannelMessage ).batch )
		: [];
}

self.onmessage = ( event: MessageEvent<FMainToUiMessage> ) => {
	const message = event.data;

	if ( message.type === EUiMsg.Init ) {
		const gameLogicPort = message.gameLogicPort;
		// a plugins' batch passed on: its buffers moved, not copied
		const created = new CSUiController(
			( m: FUiToMainMessage ) => mainThread.postMessage( m, Moved( m ) ),
			( m: FUiToGameLogicMessage ) => gameLogicPort.postMessage(
				m,
				Moved( m ),
			),
		);
		controller = created;
		gameLogicPort.onmessage = ( e: MessageEvent<FGameLogicToUiMessage> ) => (
			created.OnGameLogicMessage( e.data )
		);
	} else {
		controller?.OnMainMessage( message );
	}
};
