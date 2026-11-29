// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { expect, it, vi } from "vitest";
import {
	AuthoringWindowOptions,
	RegisterWindowChrome,
} from "../Source/WindowChrome";

it(
	"uses an opaque native resizable Windows authoring frame without changing "
		+ "other hosts",
	() => {
		expect( AuthoringWindowOptions( "win32" ) )
			.toEqual( { frame: true, transparent: false, resizable: true } );
		expect( AuthoringWindowOptions( "linux" ) )
			.toEqual( { frame: false, transparent: false, resizable: true } );
	},
);

it(
	"uses native window state, never geometry guesses or transparent backdrops",
	() => {
		let maximized = false;
		let fullscreen = false;
		const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
		const native = {
			getBounds: () => bounds,
			setBounds: vi.fn(),
			isMaximized: () => maximized,
			isFullScreen: () => fullscreen,
			minimize: vi.fn(),
			maximize: vi.fn( () => {
				maximized = true;
			} ),
			unmaximize: vi.fn( () => {
				maximized = false;
			} ),
			setFullScreen: vi.fn( ( value: boolean ) => {
				fullscreen = value;
			} ),
			close: vi.fn(),
			setBackgroundColor: vi.fn(),
			setBackgroundMaterial: vi.fn(),
		};
		let call!: ( event: { sender: unknown; }, command: unknown ) => unknown;
		const sender = {};
		RegisterWindowChrome(
			{ handle: ( _channel, listener ) => {
				call = listener;
			} },
			value => value === sender ? native : null,
			"win32",
			"10.0.22621",
			() => bounds,
			() => bounds,
			true,
		);
		const command = ( value: string ) => call( { sender }, value );
		expect( command( "state" ) )
			.toEqual(
				{ Maximized: false, Fullscreen: false, NativeCaption: true },
			);
		expect( command( "aero" ) )
			.toMatchObject( { Backdrop: false, NativeCaption: true } );
		expect( command( "opaque" ) ).toMatchObject( { Backdrop: false } );
		expect( native.setBackgroundColor ).not.toHaveBeenCalled();
		expect( native.setBackgroundMaterial ).not.toHaveBeenCalled();
		expect( command( "maximize" ) )
			.toMatchObject( { Maximized: true, Fullscreen: false } );
		expect( command( "maximize" ) )
			.toMatchObject( { Maximized: false, Fullscreen: false } );
		expect( command( "fullscreen" ) )
			.toMatchObject( { Maximized: false, Fullscreen: true } );
		expect( command( "fullscreen" ) )
			.toMatchObject( { Maximized: false, Fullscreen: false } );
		command( "minimize" ); command( "close" );
		expect( native.minimize ).toHaveBeenCalledOnce();
		expect( native.close ).toHaveBeenCalledOnce();
		expect( native.setBounds ).not.toHaveBeenCalled();
		expect( call( { sender: {} }, "close" ) )
			.toEqual( { Maximized: false, Fullscreen: false } );
		expect( native.close ).toHaveBeenCalledOnce();
		expect( () => command( "destroy" ) )
			.toThrow( "Unknown window command" );
	},
);
