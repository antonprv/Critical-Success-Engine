// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSGameOrchestrator } from "../Orchestrator";
import {
	EditorManagedCompilerReply, EditorManagedCompilerRequest,
	EditorManagedMethodResult, EditorManagedMethodSave,
} from "../Protocol/EditorPreviewProtocol";

type FReply = Record<string, unknown>;
type FPending = { Id: number; Finish: ( response: FReply | null ) => void; };
type FGame = Pick<
	CSGameOrchestrator,
	"ManagedHotReloadIdentity" | "ApplyManagedHotReload"
>;
type FHot = Pick<NonNullable<ImportMeta["hot"]>, "on" | "off" | "send">;

/** Bridges one authenticated embedded page, its running worker, and Vite. */
export function LinkManagedCompilerPreview(
	game: FGame, hot: FHot, page: Window, editorOrigin: string, token: string,
): void {
	let closed = false;
	let ready = false;
	let busy = false;
	let nextId = 0;
	let pending: FPending | undefined;

	const receive = ( response: FReply ) => {
		if ( pending && response?.requestId === pending.Id ) {
			pending.Finish( response );
		}
	};
	const request = ( data: FReply ): Promise<FReply | null> => {
		if ( closed || pending ) {
			return Promise.resolve( null );
		}
		const requestId = ++nextId;

		return new Promise( resolve => {
			const finish = ( response: FReply | null ) => {
				page.clearTimeout( timer );
				pending = undefined;
				resolve( response );
			};
			const timer = page.setTimeout( () => finish( null ), 31_000 );

			pending = { Id: requestId, Finish: finish };
			try {
				hot.send(
					EditorManagedCompilerRequest,
					{ requestId, ...data },
				);
			}
			catch {
				finish( null );
			}
		} );
	};
	const stop = () => {
		if ( closed ) {
			return;
		}
		closed = true;
		pending?.Finish( null );
		hot.off( EditorManagedCompilerReply, receive );
		page.removeEventListener( "message", save );
		page.removeEventListener( "pagehide", stop );
		try {
			hot.send(
				EditorManagedCompilerRequest,
				{ requestId: ++nextId, action: "stop" },
			);
		}
		catch {
			// The server also releases the process on socket close.
		}
	};
	const apply = async ( source: string, text: string ): Promise<string> => {
		const delta = await request( { action: "prepare", source, text } );

		if ( !delta ) {
			stop();
			return "failed";
		}
		const { Status, Id, ModuleVersionId, Metadata, Il, Pdb } = delta;

		if ( Status === "deferred" || Status === "rejected" ) {
			return Status;
		}
		if ( Status !== "prepared" || typeof Id !== "number"
			|| typeof ModuleVersionId !== "string"
			|| typeof Metadata !== "string"
			|| typeof Il !== "string" || typeof Pdb !== "string" ) {
			stop();
			return "failed";
		}
		const result = await game.ApplyManagedHotReload(
			{ ModuleVersionId, Metadata, Il, Pdb },
		);

		if ( result === null || result === "failed" ) {
			// A timeout or exception cannot establish whether the runtime
			// changed.
			stop();
			return "failed";
		}
		const ack = await request(
			{ action: "ack", id: Id, applied: result === "applied" },
		);

		if ( ack?.Status !== "acknowledged" || ack.Id !== Id ) {
			stop();
			return "failed";
		}
		return result;
	};
	const save = ( event: MessageEvent ): void => {
		const message = event.data;

		if ( event.source !== page.parent || event.origin !== editorOrigin
			|| message?.type !== EditorManagedMethodSave
			|| !Number.isSafeInteger( message.id )
			|| typeof message.source !== "string"
			|| typeof message.text !== "string"
			|| message.source.length > 1024
			|| message.text.length > 1024 * 1024 ) {
			return;
		}
		const reply = ( result: string ) => page.parent.postMessage(
			{ type: EditorManagedMethodResult, id: message.id, result },
			editorOrigin,
		);

		if ( !ready || busy ) {
			reply( "deferred" );
			return;
		}
		busy = true;
		void apply( message.source, message.text ).then( reply, () => {
			stop();
			reply( "failed" );
		} )
			.finally( () => {
				busy = false;
			} );
	};
	const start = async (): Promise<void> => {
		const deadline = Date.now() + 30_000;

		while ( !closed && Date.now() < deadline ) {
			const mvid = await game.ManagedHotReloadIdentity();

			if ( mvid ) {
				const response = await request(
					{ action: "start", mvid, token },
				);

				ready = response?.Status === "ready"
					&& response.ModuleVersionId === mvid;
				if ( !ready ) {
					stop();
				}
				return;
			}
			if ( !closed ) {
				await new Promise<void>(
					resolve => page.setTimeout( resolve, 500 ),
				);
			}
		}
		stop();
	};

	page.addEventListener( "message", save );
	page.addEventListener( "pagehide", stop );
	hot.on( EditorManagedCompilerReply, receive );
	void start().catch( stop );
}
