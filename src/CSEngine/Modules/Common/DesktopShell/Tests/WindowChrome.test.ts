// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import {
	ExposeWindowChrome,
	RegisterWindowChrome,
	type WindowChromeApi,
} from "../Source/WindowChrome";

describe( "the native window bridge", () => {
	it(
		"controls only the sender's window and rejects unknown commands",
		() => {
			const native = {
				isMaximized: vi.fn( () => false ),
				isFullScreen: vi.fn( () => false ),
				minimize: vi.fn(),
				maximize: vi.fn(),
				unmaximize: vi.fn(),
				close: vi.fn(),
				setBackgroundColor: vi.fn(),
				setBackgroundMaterial: vi.fn(),
			};
			const find = vi.fn( () => native as typeof native | null );
			let call!: (
				event: { sender: unknown; },
				command: unknown,
			) => unknown;
			RegisterWindowChrome( { handle: ( _channel, listener ) => {
				call = listener;
			} }, find );
			const sender = {};
			expect( call( { sender }, "state" ) )
				.toEqual( { Maximized: false, Fullscreen: false } );
			expect( find ).toHaveBeenCalledWith( sender );
			call( { sender }, "minimize" );
			expect( native.minimize ).toHaveBeenCalledOnce();
			expect( call( { sender }, "maximize" ) )
				.toEqual( { Maximized: true, Fullscreen: false } );
			expect( native.maximize ).toHaveBeenCalledOnce();
			native.isMaximized.mockReturnValue( true );
			native.isFullScreen.mockReturnValue( true );
			expect( call( { sender }, "maximize" ) )
				.toEqual( { Maximized: false, Fullscreen: true } );
			expect( native.unmaximize ).toHaveBeenCalledOnce();
			call( { sender }, "close" );
			expect( native.close ).toHaveBeenCalledOnce();
			expect( () => call( { sender }, "destroy" ) )
				.toThrow( "Unknown window command" );
			find.mockReturnValue( null );
			expect( call( { sender }, "close" ) )
				.toEqual( { Maximized: false, Fullscreen: false } );
			expect( native.close ).toHaveBeenCalledOnce();
		},
	);
	it( "uses system glass only on Windows and restores an opaque backdrop", () => {
		const native = {
			isMaximized: () => false, isFullScreen: () => false,
			minimize: vi.fn(), maximize: vi.fn(), unmaximize: vi.fn(), close: vi.fn(),
			setBackgroundColor: vi.fn(), setBackgroundMaterial: vi.fn(),
		};
		let call!: ( event: { sender: unknown; }, command: unknown ) => unknown;

		for ( const platform of ["win32", "linux"] ) {
			RegisterWindowChrome( { handle: ( _channel, listener ) => {
				call = listener;
			} }, () => native, platform, "10.0.22621" );
			expect( call( { sender: {} }, "aero" ) ).toMatchObject( { Backdrop: platform === "win32" } );
			expect( call( { sender: {} }, "opaque" ) ).toMatchObject( { Backdrop: false } );
		}
		RegisterWindowChrome( { handle: ( _channel, listener ) => {
			call = listener;
		} }, () => native, "win32", "10.0.19045" );
		expect( call( { sender: {} }, "aero" ) ).toMatchObject( { Backdrop: false } );
		expect( native.setBackgroundMaterial.mock.calls ).toEqual( [["acrylic"], ["none"]] );
		expect( native.setBackgroundColor.mock.calls ).toEqual( [["#00000000"], ["#222222"]] );
	} );
	it( "exposes only the window command API to a sandboxed page", async () => {
		let api!: WindowChromeApi;
		const invoke = vi.fn(
			async () => ( { Maximized: false, Fullscreen: false } ),
		);
		ExposeWindowChrome( { exposeInMainWorld: ( key, value ) => {
			expect( key ).toBe( "cseWindow" ); api = value;
		} }, { invoke } );
		expect( await api.Command( "minimize" ) )
			.toEqual( { Maximized: false, Fullscreen: false } );
		expect( invoke )
			.toHaveBeenCalledWith( "cse:window-command", "minimize" );
	} );
} );
