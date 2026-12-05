// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSGameOrchestrator } from "../Orchestrator";
import type { FScenePreviewSnapshot } from "../../Engine/Scenes/SceneManager";

export function ReadEditorPreviewOrigin( page: Window ): string | undefined {
	const origin = new URLSearchParams( page.location.search ).get( "cseEditorOrigin" );

	return page.parent !== page && origin && /^http:\/\/127\.0\.0\.1:\d+$/.test( origin )
		? origin : undefined;
}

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
	game: Pick<CSGameOrchestrator, "PauseFrames" | "ResumeFrames">
		& Partial<Pick<
			CSGameOrchestrator,
			"CaptureInspectorField" | "DrainProjectLogs" | "ApplyMethodBody"
		>> & {
			CaptureAuthoredPoses( expectedSceneId?: string, membershipOnly?: boolean, knownMembershipRevision?: string ): Promise<FScenePreviewSnapshot | null>;
		},
	page: Window = window,
): void {
	const parent = page.parent;
	const origin = ReadEditorPreviewOrigin( page );

	if ( !origin ) {
		return;
	}
	let pending = false;
	let capturing = false;
	let readingInspector = false;

	page.addEventListener( "message", async ( event ) => {
		if ( event.source !== parent || event.origin !== origin ) {
			return;
		}
		const message = event.data;

		if ( message?.type === "cse-editor-preview-drain-request"
			&& Number.isSafeInteger( message.id ) ) {
			let ok = false;

			try {
				ok = await game.DrainProjectLogs?.() ?? false;
			} catch {
				ok = false;
			} finally {
				parent.postMessage( {
					type: "cse-editor-preview-drain-result", id: message.id, ok,
				}, origin );
			}
			return;
		}

		if ( message?.type === "cse-editor-preview-inspector-request" ) {
			const request = message.request;
			if ( readingInspector || !game.CaptureInspectorField
				|| ( request?.managed !== undefined && request.managed !== true )
				|| !Number.isSafeInteger( message.id ) || !request
				|| !Number.isSafeInteger( request.sourceIndex ) || request.sourceIndex < 0
				|| ![request.sceneId, request.localEntityId, request.componentName, request.field]
					.every( value => typeof value === "string" && value.length > 0 && value.length <= 256 ) ) {
				return;
			}
			const { sceneId, sourceIndex, localEntityId, componentName, field, managed } = request;
			readingInspector = true;
			try {
				const snapshot = await game.CaptureInspectorField( {
					sceneId, sourceIndex, localEntityId, componentName, field, ...( managed ? { managed: true } : {} ),
				} );
				parent.postMessage( { type: "cse-editor-preview-inspector-result", id: message.id, snapshot }, origin );
			} finally {
				readingInspector = false;
			}
			return;
		}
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
		if ( message?.type === "cse-editor-preview-method-request" ) {
			if ( !Number.isSafeInteger( message.id ) ) {
				return;
			}
			const componentName = message.componentName;
			const methodName = message.methodName;
			const body = message.body;
			const namesOk = typeof componentName === "string"
				&& componentName.length > 0 && componentName.length <= 256
				&& typeof methodName === "string"
				&& methodName.length > 0 && methodName.length <= 256;
			const bodyOk = typeof body === "string" && body.length <= 16384;
			let result: "applied" | "deferred" = "deferred";

			if ( namesOk && bodyOk ) {
				try {
					const value = await game.ApplyMethodBody?.(
						componentName, methodName, body,
					);

					if ( value === "applied" ) {
						result = "applied";
					}
				} catch {
					result = "deferred";
				}
			}
			parent.postMessage( {
				type: "cse-editor-preview-method-result",
				id: message.id, result,
			}, origin );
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
