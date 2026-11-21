// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { Orchestrator } from "../Orchestrator";

/** Accept transport commands from the editor hosting this preview. */
export function LinkEditorPreview(
	game: Pick<Orchestrator, "PauseFrames" | "ResumeFrames">,
	page: Window = window,
): void {
	const parent = page.parent;
	const origin = new URLSearchParams( page.location.search )
		.get( "cseEditorOrigin" );

	if ( parent === page || !origin
		|| !/^http:\/\/127\.0\.0\.1:\d+$/.test( origin ) ) {
		return;
	}
	let pending = false;

	page.addEventListener( "message", async ( event ) => {
		if ( event.source !== parent || event.origin !== origin ) {
			return;
		}
		const message = event.data;

		if ( message?.type !== "cse-editor-preview-request"
			|| !Number.isSafeInteger( message.id )
			|| typeof message.paused !== "boolean" ) {
			return;
		}
		let ok = false;

		if ( !pending ) {
			pending = true;
			try {
				if ( message.paused ) {
					await game.PauseFrames();
				} else {
					game.ResumeFrames();
				}
				ok = true;
			} catch {
				// The editor keeps the last confirmed transport state.
			} finally {
				pending = false;
			}
		}
		parent.postMessage( {
			type: "cse-editor-preview-result", id: message.id, ok,
		}, origin );
	} );
	parent.postMessage( { type: "cse-editor-preview-ready" }, origin );
}
