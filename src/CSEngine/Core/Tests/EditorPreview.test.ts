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

it( "rejects overlapping transport and can retry a failed pause", async () => {
	const origin = "http://127.0.0.1:4321";
	const parent = { postMessage: vi.fn() };
	const document = { pointerLockElement: null, exitPointerLock: vi.fn() };
	const location = { search: "?cseEditorOrigin=https://example.invalid" };
	const page = Object.assign( new EventTarget(), {
		parent, document, location,
	} );
	let failPause!: ( error: Error ) => void;
	const firstPause = new Promise<void>( ( _resolve, reject ) => {
		failPause = reject;
	} );
	const game = {
		PauseFrames: vi.fn().mockReturnValueOnce( firstPause )
			.mockResolvedValue( undefined ),
		ResumeFrames: vi.fn(),
		CaptureAuthoredPoses: vi.fn(),
	};
	LinkEditorPreview( game, page as unknown as Window );
	expect( parent.postMessage ).not.toHaveBeenCalled();
	location.search = "?cseEditorOrigin=" + origin;
	LinkEditorPreview( game, page as unknown as Window );

	const sendPause = ( id: number, paused: boolean | string = true ) => {
		const event = new MessageEvent( "message", {
			origin, data: { type: "cse-editor-preview-request", id, paused },
		} );
		Object.defineProperty( event, "source", { value: parent } );
		page.dispatchEvent( event );
	};
	const expectReply = ( id: number, ok: boolean ) => {
		expect( parent.postMessage ).toHaveBeenCalledWith(
			{ type: "cse-editor-preview-result", id, ok }, origin,
		);
	};

	sendPause( 0, "true" );
	expect( game.PauseFrames ).not.toHaveBeenCalled();
	sendPause( 1 );
	sendPause( 2 );
	expectReply( 2, false );
	expect( game.PauseFrames ).toHaveBeenCalledOnce();
	failPause( new Error( "pause failed" ) );
	await vi.waitFor( () => expectReply( 1, false ) );
	sendPause( 3 );
	await vi.waitFor( () => expectReply( 3, true ) );
	expect( document.exitPointerLock ).not.toHaveBeenCalled();
} );

it( "bounds Inspector reads to the hosting editor and one in-flight request", async () => {
	const origin = "http://127.0.0.1:4321";
	const parent = { postMessage: vi.fn() };
	const page = Object.assign( new EventTarget(), {
		parent, location: { search: "?cseEditorOrigin=" + origin },
	} );
	const game = {
		PauseFrames: vi.fn(),
		ResumeFrames: vi.fn(),
		CaptureAuthoredPoses: vi.fn(),
		CaptureInspectorField: vi.fn().mockResolvedValue( { value: 42 } ),
	};
	LinkEditorPreview( game, page as unknown as Window );
	const request = {
		sceneId: "scene", sourceIndex: 0, localEntityId: "entity",
		componentName: "Example", field: "count", managed: true,
	};
	const send = ( sender: string, source: object, field: string ) => {
		const event = new MessageEvent( "message", {
			origin: sender, data: {
				type: "cse-editor-preview-inspector-request", id: 8,
				request: { ...request, field },
			},
		} );
		Object.defineProperty( event, "source", { value: source } );
		page.dispatchEvent( event );
	};
	send( origin + "0", parent, "count" );
	send( origin, {}, "count" );
	send( origin, parent, "a".repeat( 257 ) );
	expect( game.CaptureInspectorField ).not.toHaveBeenCalled();
	send( origin, parent, "count" );
	send( origin, parent, "count" );
	await Promise.resolve();
	expect( game.CaptureInspectorField ).toHaveBeenCalledExactlyOnceWith( request );
	expect( parent.postMessage ).toHaveBeenCalledWith(
		{ type: "cse-editor-preview-inspector-result", id: 8, snapshot: { value: 42 } }, origin,
	);
	game.CaptureInspectorField.mockClear();
	const plain = {
		sceneId: "scene", sourceIndex: 0, localEntityId: "entity",
		componentName: "Example", field: "count",
	};
	const plainEvent = new MessageEvent( "message", {
		origin, data: {
			type: "cse-editor-preview-inspector-request", id: 9,
			request: plain,
		},
	} );

	Object.defineProperty( plainEvent, "source", { value: parent } );
	page.dispatchEvent( plainEvent );
	await vi.waitFor( () => {
		expect( game.CaptureInspectorField ).toHaveBeenCalledExactlyOnceWith( plain );
	} );
} );

it( "answers an editor drain from the page drain", async () => {
	const origin = "http://127.0.0.1:4321";
	const parent = { postMessage: vi.fn() };
	const page = Object.assign( new EventTarget(), {
		parent,
		location: { search: "?cseEditorOrigin=" + origin },
	} );
	const pending: Array<( value: boolean ) => void> = [];
	const game = {
		PauseFrames: vi.fn(),
		ResumeFrames: vi.fn(),
		CaptureAuthoredPoses: vi.fn(),
		DrainProjectLogs: vi.fn( () => new Promise<boolean>( resolve => {
			pending.push( resolve );
		} ) ),
	};

	LinkEditorPreview( game, page as unknown as Window );
	parent.postMessage.mockClear();
	const send = (
		data: unknown,
		sender = origin,
		source: object = parent,
	): void => {
		const event = new MessageEvent( "message", {
			origin: sender,
			data,
		} );

		Object.defineProperty( event, "source", { value: source } );
		page.dispatchEvent( event );
	};
	const result = ( id: number, ok: boolean ): void => {
		expect( parent.postMessage ).toHaveBeenCalledWith( {
			type: "cse-editor-preview-drain-result",
			id,
			ok,
		}, origin );
	};

	send(
		{ type: "cse-editor-preview-drain-request", id: 4 },
		origin + "0",
	);
	send(
		{ type: "cse-editor-preview-drain-request", id: 4 },
		origin,
		{},
	);
	send( { type: "cse-editor-preview-drain-request", id: 1.5 } );
	send( { type: "cse-editor-preview-drain-request", id: "4" } );
	expect( game.DrainProjectLogs ).not.toHaveBeenCalled();
	send( { type: "cse-editor-preview-drain-request", id: 8 } );
	send( { type: "cse-editor-preview-drain-request", id: 9 } );
	expect( pending ).toHaveLength( 2 );
	expect( game.PauseFrames ).not.toHaveBeenCalled();
	pending[0]?.( true );
	pending[1]?.( false );
	await vi.waitFor( () => result( 8, true ) );
	result( 9, false );

	game.DrainProjectLogs.mockRejectedValueOnce( new Error( "closed" ) );
	send( { type: "cse-editor-preview-drain-request", id: 6 } );
	await vi.waitFor( () => result( 6, false ) );
} );

it( "answers false when the preview has no drain", async () => {
	const origin = "http://127.0.0.1:4321";
	const parent = { postMessage: vi.fn() };
	const page = Object.assign( new EventTarget(), {
		parent,
		location: { search: "?cseEditorOrigin=" + origin },
	} );
	const game = {
		PauseFrames: vi.fn(),
		ResumeFrames: vi.fn(),
		CaptureAuthoredPoses: vi.fn(),
	};

	LinkEditorPreview( game, page as unknown as Window );
	parent.postMessage.mockClear();
	const event = new MessageEvent( "message", {
		origin,
		data: { type: "cse-editor-preview-drain-request", id: 7 },
	} );

	Object.defineProperty( event, "source", { value: parent } );
	page.dispatchEvent( event );
	await vi.waitFor( () => {
		expect( parent.postMessage ).toHaveBeenCalledWith( {
			type: "cse-editor-preview-drain-result",
			id: 7,
			ok: false,
		}, origin );
	} );
	expect( game.PauseFrames ).not.toHaveBeenCalled();
} );

it( "forwards one method body and keeps the last result otherwise", async () => {
	const origin = "http://127.0.0.1:4321";
	const parent = { postMessage: vi.fn() };
	const page = Object.assign( new EventTarget(), {
		parent,
		location: { search: "?cseEditorOrigin=" + origin },
	} );
	const game = {
		PauseFrames: vi.fn(),
		ResumeFrames: vi.fn(),
		CaptureAuthoredPoses: vi.fn(),
		ApplyMethodBody: vi.fn().mockResolvedValue( "applied" ),
	};
	const send = ( data: unknown, source: object = parent ): void => {
		const event = new MessageEvent( "message", { origin, data } );

		Object.defineProperty( event, "source", { value: source } );
		page.dispatchEvent( event );
	};
	const result = (
		id: number, value: "applied" | "deferred",
	): void => {
		expect( parent.postMessage ).toHaveBeenCalledWith( {
			type: "cse-editor-preview-method-result",
			id, result: value,
		}, origin );
	};

	LinkEditorPreview( game, page as unknown as Window );
	parent.postMessage.mockClear();
	send( {
		type: "cse-editor-preview-method-request", id: 1.5,
		componentName: "Counter", methodName: "Read", body: "return 1;",
	} );
	send( {
		type: "cse-editor-preview-method-request", id: 4,
		componentName: "", methodName: "Read", body: "return 1;",
	} );
	send( {
		type: "cse-editor-preview-method-request", id: 5,
		componentName: "Counter", methodName: "a".repeat( 257 ),
		body: "return 1;",
	} );
	send( {
		type: "cse-editor-preview-method-request", id: 6,
		componentName: 1, methodName: "Read", body: "return 1;",
	} );
	send( {
		type: "cse-editor-preview-method-request", id: 7,
		componentName: "Counter", methodName: "Read",
		body: "return 1;".padEnd( 16385, " " ),
	} );
	send( {
		type: "cse-editor-preview-method-request", id: 13,
		componentName: "a".repeat( 257 ), methodName: "Read",
		body: "return 1;",
	} );
	send( {
		type: "cse-editor-preview-method-request", id: 14,
		componentName: "Counter", methodName: 1, body: "return 1;",
	} );
	send( {
		type: "cse-editor-preview-method-request", id: 15,
		componentName: "Counter", methodName: "", body: "return 1;",
	} );
	send( {
		type: "cse-editor-preview-method-request", id: 16,
		componentName: "Counter", methodName: "Read", body: 1,
	} );
	expect( game.ApplyMethodBody ).not.toHaveBeenCalled();
	await vi.waitFor( () => result( 4, "deferred" ) );
	result( 5, "deferred" );
	result( 6, "deferred" );
	result( 7, "deferred" );
	result( 13, "deferred" );
	result( 14, "deferred" );
	result( 15, "deferred" );
	result( 16, "deferred" );

	send( {
		type: "cse-editor-preview-method-request", id: 8,
		componentName: "Counter", methodName: "Read",
		body: "return this.Value + 3;",
	} );
	await vi.waitFor( () => result( 8, "applied" ) );
	expect( game.ApplyMethodBody ).toHaveBeenCalledExactlyOnceWith(
		"Counter", "Read", "return this.Value + 3;",
	);
	game.ApplyMethodBody.mockResolvedValueOnce( "deferred" );
	send( {
		type: "cse-editor-preview-method-request", id: 9,
		componentName: "Counter", methodName: "Read", body: "return 1;",
	} );
	await vi.waitFor( () => result( 9, "deferred" ) );
	game.ApplyMethodBody.mockResolvedValueOnce( null );
	send( {
		type: "cse-editor-preview-method-request", id: 10,
		componentName: "Counter", methodName: "Read", body: "return 1;",
	} );
	await vi.waitFor( () => result( 10, "deferred" ) );
	game.ApplyMethodBody.mockRejectedValueOnce( new Error( "closed" ) );
	send( {
		type: "cse-editor-preview-method-request", id: 11,
		componentName: "Counter", methodName: "Read", body: "return 1;",
	} );
	await vi.waitFor( () => result( 11, "deferred" ) );

	const bare = {
		PauseFrames: vi.fn(),
		ResumeFrames: vi.fn(),
		CaptureAuthoredPoses: vi.fn(),
	};
	const quiet = { postMessage: vi.fn() };
	const other = Object.assign( new EventTarget(), {
		parent: quiet,
		location: { search: "?cseEditorOrigin=" + origin },
	} );

	LinkEditorPreview( bare, other as unknown as Window );
	quiet.postMessage.mockClear();
	const event = new MessageEvent( "message", {
		origin,
		data: {
			type: "cse-editor-preview-method-request", id: 12,
			componentName: "Counter", methodName: "Read", body: "return 1;",
		},
	} );

	Object.defineProperty( event, "source", { value: quiet } );
	other.dispatchEvent( event );
	await vi.waitFor( () => {
		expect( quiet.postMessage ).toHaveBeenCalledWith( {
			type: "cse-editor-preview-method-result",
			id: 12, result: "deferred",
		}, origin );
	} );
	expect( game.PauseFrames ).not.toHaveBeenCalled();
} );
