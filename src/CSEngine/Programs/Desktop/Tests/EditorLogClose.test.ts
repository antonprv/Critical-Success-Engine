// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, expect, it, vi } from "vitest";
import {
	EditorLogDrainRequest,
	EditorLogDrainResult,
	HoldEditorCloseForLogDrain,
	type IEditorCloseWindow,
} from "../Source/Main/EditorLogClose";

afterEach( () => { vi.useRealTimers(); } );

function Window( crashed = false ): {
	window: IEditorCloseWindow;
	close: ReturnType<typeof vi.fn>;
	sent: unknown[][];
	fire(event: { preventDefault(): void; }): void;
	answer(sender: unknown, request: number, ok: boolean): void;
} {
	const sent: unknown[][] = [];
	const close = vi.fn();
	const webContents = {
		send: ( ...args: unknown[] ) => { sent.push( args ); },
		isCrashed: () => crashed,
	};
	let onClose: ( event: { preventDefault(): void; } ) => void = () => undefined;
	let onResult: ( event: { sender: unknown; }, request: number, ok: boolean ) => void
		= () => undefined;
	const window: IEditorCloseWindow = {
		on: ( _event, listener ) => { onClose = listener; },
		close,
		webContents,
	};

	HoldEditorCloseForLogDrain( window, {
		on: ( channel, listener ) => {
			if ( channel === EditorLogDrainResult ) onResult = listener;
		},
	} );
	return {
		window, close, sent,
		fire: ( event ) => onClose( event ),
		answer: ( sender, request, ok ) => onResult( { sender }, request, ok ),
	};
}

it( "holds the editor window until the page finishes the log drain", () => {
	const prevent = vi.fn();
	const held = Window();

	held.fire( { preventDefault: prevent } );
	expect( prevent ).toHaveBeenCalledOnce();
	expect( held.close ).not.toHaveBeenCalled();
	expect( held.sent ).toEqual( [[EditorLogDrainRequest, 1]] );
	held.answer( {}, 1, true );
	expect( held.close ).not.toHaveBeenCalled();
	held.answer( held.window.webContents, 9, true );
	expect( held.close ).not.toHaveBeenCalled();
	held.answer( held.window.webContents, 1, false );
	expect( held.close ).toHaveBeenCalledOnce();
	held.fire( { preventDefault: prevent } );
	expect( prevent ).toHaveBeenCalledOnce();
} );

it( "lets a crashed editor window close without a drain", () => {
	const prevent = vi.fn();
	const held = Window( true );

	held.fire( { preventDefault: prevent } );
	expect( prevent ).not.toHaveBeenCalled();
	expect( held.sent ).toEqual( [] );
} );

it( "closes the editor window when the page never answers the drain", () => {
	vi.useFakeTimers();
	const prevent = vi.fn();
	const held = Window();

	held.fire( { preventDefault: prevent } );
	held.fire( { preventDefault: prevent } );
	expect( held.sent ).toEqual( [[EditorLogDrainRequest, 1]] );
	vi.advanceTimersByTime( 3000 );
	expect( held.close ).toHaveBeenCalledOnce();
} );
