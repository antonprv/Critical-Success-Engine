// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import { LinkEditorPreview } from
	"../Source/Workers/OrchestratorUtils/EditorPreview";

it( "confirms pause after the barrier to the hosting editor", async () => {
	const origin = "http://127.0.0.1:4321";
	const parent = { postMessage: vi.fn() };
	const document = Object.assign( new EventTarget(), {
		pointerLockElement: {} as object | null, exitPointerLock: vi.fn(),
	} );
	const page = Object.assign( new EventTarget(), {
		parent, document, location: { search: "?cseEditorOrigin=" + origin },
	} );
	let finish!: () => void;
	const game = {
		PauseFrames: vi.fn( () => new Promise<void>( ( resolve ) => {
			finish = resolve;
		} ) ),
		ResumeFrames: vi.fn(),
		CaptureAuthoredPoses: vi.fn().mockResolvedValue( null ),
	};

	LinkEditorPreview( game, page as unknown as Window );
	expect( parent.postMessage ).toHaveBeenCalledWith(
		{ type: "cse-editor-preview-ready" }, origin,
	);
	parent.postMessage.mockClear();
	const send = ( sender: string, paused: boolean ) => {
		const event = new MessageEvent( "message", {
			origin: sender,
			data: { type: "cse-editor-preview-request", id: 5, paused },
		} );

		Object.defineProperty( event, "source", { value: parent } );
		page.dispatchEvent( event );
	};

	send( "http://127.0.0.1:4322", true );
	expect( game.PauseFrames ).not.toHaveBeenCalled();
	send( origin, true );
	expect( game.PauseFrames ).toHaveBeenCalledOnce();
	expect( parent.postMessage ).not.toHaveBeenCalled();
	finish();
	await Promise.resolve();
	expect( document.exitPointerLock ).toHaveBeenCalledOnce();
	expect( parent.postMessage ).not.toHaveBeenCalled();
	document.pointerLockElement = null;
	document.dispatchEvent( new Event( "pointerlockchange" ) );
	await Promise.resolve();
	expect( parent.postMessage ).toHaveBeenCalledWith(
		{ type: "cse-editor-preview-result", id: 5, ok: true }, origin,
	);
	send( origin, false );
	expect( game.ResumeFrames ).toHaveBeenCalledOnce();

	const request = new MessageEvent( "message", {
		origin, data: { type: "cse-editor-preview-pose-request", id: 8 },
	} );

	Object.defineProperty( request, "source", { value: parent } );
	page.dispatchEvent( request );
	page.dispatchEvent( request );
	await Promise.resolve();
	expect( game.CaptureAuthoredPoses ).toHaveBeenCalledOnce();
	expect( parent.postMessage ).toHaveBeenCalledWith(
		{ type: "cse-editor-preview-poses", id: 8, snapshot: null }, origin,
	);
} );
