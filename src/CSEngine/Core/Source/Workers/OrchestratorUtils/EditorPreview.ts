// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSGameOrchestrator } from "../Orchestrator";
import type { FScenePreviewSnapshot } from "../../Engine/Scenes/SceneManager";

/** Return the mouse to the editor before enabling its transport controls. */
function ReleasePreviewPointer( document: Document ): Promise<void> {
	if ( !document.pointerLockElement ) {
		return Promise.resolve();
	}
	return new Promise( ( resolve ) => {
		const unlocked = () => {
			if ( !document.pointerLockElement ) {
				document.removeEventListener( "pointerlockchange", unlocked );
				resolve();
			}
		};

		document.addEventListener( "pointerlockchange", unlocked );
		document.exitPointerLock();
		unlocked();
	} );
}

/** Accept transport commands from the editor hosting this preview. */
export function LinkEditorPreview(
	game: Pick<CSGameOrchestrator, "PauseFrames" | "ResumeFrames"> & {
		CaptureAuthoredPoses( expectedSceneId?: string, membershipOnly?: boolean, knownMembershipRevision?: string ): Promise<FScenePreviewSnapshot | null>;
	},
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
	let capturing = false;

	page.addEventListener( "message", async ( event ) => {
		if ( event.source !== parent || event.origin !== origin ) {
			return;
		}
		const message = event.data;

		if ( message?.type === "cse-editor-preview-pose-request"
			&& Number.isSafeInteger( message.id )
			&& ( message.expectedSceneId === undefined || typeof message.expectedSceneId === "string" )
			&& ( message.membershipOnly === undefined || message.membershipOnly === true )
			&& ( message.knownMembershipRevision === undefined
				|| ( message.membershipOnly === true
					&& typeof message.knownMembershipRevision === "string"
					&& message.knownMembershipRevision.length <= 128 ) ) ) {
			if ( !capturing ) {
				capturing = true;
				try {
					const snapshot = await game.CaptureAuthoredPoses( message.expectedSceneId, message.membershipOnly, message.knownMembershipRevision );

					parent.postMessage( {
						type: "cse-editor-preview-poses",
						id: message.id,
						snapshot,
					}, origin );
				} finally {
					capturing = false;
				}
			}
			return;
		}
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
					await ReleasePreviewPointer( page.document );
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
