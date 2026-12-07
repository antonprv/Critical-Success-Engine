// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WriteElectronShell } from "../Source/Main/ProjectElectronShell";

const kept: string[] = [];

afterEach( () => {
	for ( const folder of kept.splice( 0 ) ) {
		rmSync( folder, { recursive: true, force: true } );
	}
} );

function Boot(
	logs: boolean,
	env: Record<string, string>,
	args: string[],
	configuration?: "Dev" | "Test" | "Prod",
): {
	directory: string;
	fail: ( error: Error ) => void;
	write: ( line: string, severity: string ) => void;
	exits: number[];
	reported: ReturnType<typeof vi.fn>;
	userData: () => string;
} {
	const directory = mkdtempSync( join( tmpdir(), "cse-shell-log-" ) );

	kept.push( directory );
	WriteElectronShell( directory, "Moon", { Logs: logs, ...( configuration ? { LogConfiguration: configuration } : {} ) } );
	const exits: number[] = [];
	const paths = new Map<string, string>( [
		["userData", join( directory, "user-data" )],
	] );
	const handlers = new Map<string, ( error: Error ) => void>();
	const reported = vi.fn();
	const nodeRequire = createRequire( join( directory, "electron-main.cjs" ) );
	const source = readFileSync( join( directory, "electron-main.cjs" ), "utf8" );
	const electron = {
		app: {
			commandLine: { appendSwitch: () => undefined },
			exit: ( code: number ) => {
				exits.push( code );
			},
			getPath: ( key: string ) => {
				const value = paths.get( key );

				if ( value === undefined ) {
					throw new Error( "no path " + key );
				}
				return value;
			},
			getVersion: () => "0",
			on: () => undefined,
			quit: () => undefined,
			requestSingleInstanceLock: () => true,
			setPath: ( key: string, value: string ) => {
				paths.set( key, value );
			},
			whenReady: () => new Promise( () => undefined ),
		},
		BrowserWindow: class BrowserWindow {},
		ipcMain: { handle: () => undefined, on: () => undefined },
		Menu: {},
		screen: {},
		utilityProcess: {},
	};

	const write = runInNewContext(
		"(function (__dirname, require, process) {\n"
			+ source
			+ "\nreturn log;\n})(__dirname, require, process)",
		{
			__dirname: directory,
			Buffer,
			console: {
				debug: reported,
				error: reported,
				log: reported,
				warn: reported,
			},
			process: {
				argv: ["electron", join( directory, "electron-main.cjs" ), ...args],
				env,
				execPath: join( directory, "Moon.exe" ),
				on: ( event: string, handler: ( error: Error ) => void ) => {
					handlers.set( event, handler );
				},
				platform: "win32",
			},
			require: ( id: string ) => id === "electron" ? electron
				: id === "node:http" ? {
					createServer: () => ( {
						address: () => ( { port: 9 } ),
						close: () => undefined,
						listen: (
							_port: number,
							_host: string,
							callback: () => void,
						) => {
							callback();
						},
						on: () => undefined,
					} ),
				}
				: nodeRequire( id ),
		},
		{ filename: join( directory, "electron-main.cjs" ) },
	) as ( line: string, severity: string ) => void;
	const fail = handlers.get( "uncaughtException" );

	if ( fail === undefined ) {
		throw new Error( "the shell did not listen for uncaught failures" );
	}
	return {
		directory,
		fail,
		write,
		exits,
		reported,
		userData: () => paths.get( "userData" ) ?? "",
	};
}

describe( "packaged project shell log", () => {
	it( "keeps Prod failures in the writable application profile even without legacy cseLogs", () => {
		const portable = mkdtempSync( join( tmpdir(), "cse-shell-prod-" ) );
		kept.push( portable );
		const shell = Boot( false, { PORTABLE_EXECUTABLE_DIR: portable }, [], "Prod" );
		shell.fail( new Error( "production failure" ) );
		expect( readFileSync( join( shell.userData(), "Saved", "Logs", "main.log" ), "utf8" ) ).toContain( "uncaught: Error: production failure" );
		expect( existsSync( join( portable, "Logs", "main.log" ) ) ).toBe( false );
		expect( shell.exits ).toEqual( [1] );
	} );


	it( "uses the configured profile and retains warnings and errors in Prod", () => {
		for ( const configuration of ["Dev", "Test", "Prod"] as const ) {
			const shell = Boot( false, {}, [], configuration );
			shell.write( "host info", "Info" );
			shell.write( "host warning", "Warning" );
			shell.write( "host error", "Error" );
			const text = readFileSync( join( shell.userData(), "Saved", "Logs", "main.log" ), "utf8" );
			expect( text.includes( "host info" ) ).toBe( configuration !== "Prod" );
			expect( text ).toContain( "host warning" );
			expect( text ).toContain( "host error" );
		}
	} );

	it( "bounds UTF-8 bytes and rotates three generations without losing the newest line", () => {
		const shell = Boot( false, {}, [], "Test" );
		const directory = join( shell.userData(), "Saved", "Logs" );
		for ( let i = 0; i < 400; i++ ) {
			shell.write( "marker " + i + " " + "界".repeat( 3000 ), "Warning" );
		}
		for ( const file of ["main.log", "main.1.log", "main.2.log"] ) {
			const text = readFileSync( join( directory, file ), "utf8" );
			expect( Buffer.byteLength( text ) ).toBeLessThanOrEqual( 262144 );
			expect( text.endsWith( "\n" ) ).toBe( true );
			expect( text ).not.toContain( "marker 0 " );
		}
		expect( readFileSync( join( directory, "main.log" ), "utf8" ) ).toContain( "marker 399 " );
		expect( existsSync( join( directory, "main.3.log" ) ) ).toBe( false );
		expect( shell.reported ).not.toHaveBeenCalled();
	} );

	it( "preserves existing oversized history without partial rotation", () => {
		const shell = Boot( false, {}, [], "Test" );
		const directory = join( shell.userData(), "Saved", "Logs" );
		mkdirSync( directory, { recursive: true } );
		const oversized = "x".repeat( 262145 );
		writeFileSync( join( directory, "main.log" ), oversized );
		writeFileSync( join( directory, "main.1.log" ), "previous" );
		writeFileSync( join( directory, "main.2.log" ), "oldest" );
		shell.write( "new", "Warning" );
		expect( readFileSync( join( directory, "main.log" ), "utf8" ) ).toBe( oversized );
		expect( readFileSync( join( directory, "main.1.log" ), "utf8" ) ).toBe( "previous" );
		expect( readFileSync( join( directory, "main.2.log" ), "utf8" ) ).toBe( "oldest" );
		expect( shell.reported ).toHaveBeenCalledTimes( 1 );
	} );

	it( "reports a configured storage failure once and still exits", () => {
		const shell = Boot( false, {}, [], "Prod" );
		mkdirSync( join( shell.userData(), "Saved" ), { recursive: true } );
		writeFileSync( join( shell.userData(), "Saved", "Logs" ), "blocked" );
		shell.fail( new Error( "first" ) );
		shell.fail( new Error( "second" ) );
		expect( shell.exits ).toEqual( [1, 1] );
		expect( shell.reported ).toHaveBeenCalledTimes( 1 );
		expect( shell.reported ).toHaveBeenCalledWith( expect.stringContaining( "Desktop host log unavailable" ) );
		expect( readFileSync( join( shell.userData(), "Saved", "Logs" ), "utf8" ) ).toBe( "blocked" );
	} );

	it( "appends an uncaught failure to Logs/main.log beside the executable", () => {
		const portable = mkdtempSync( join( tmpdir(), "cse-shell-portable-" ) );

		kept.push( portable );
		const shell = Boot( true, { PORTABLE_EXECUTABLE_DIR: portable }, [] );
		const bare = new Error( "plain" );

		delete bare.stack;
		shell.fail( new Error( "boom" ) );
		shell.fail( bare );
		const text = readFileSync( join( portable, "Logs", "main.log" ), "utf8" );

		expect( text ).toMatch(
			/^\d{4}-\d\d-\d\dT[\d:.]+Z uncaught: Error: boom/,
		);
		expect( text ).toContain( "uncaught: plain" );
		expect( shell.exits ).toEqual( [1, 1] );
	} );

	it( "an AppImage writes that same Logs folder beside the image", () => {
		const imageFolder = mkdtempSync( join( tmpdir(), "cse-shell-image-" ) );
		const image = join( imageFolder, "Moon.AppImage" );

		kept.push( imageFolder );
		const shell = Boot( true, { APPIMAGE: image }, [] );

		shell.fail( new Error( "image" ) );
		expect( readFileSync( join( imageFolder, "Logs", "main.log" ), "utf8" ) )
			.toContain( "uncaught: Error: image" );
		expect( shell.exits ).toEqual( [1] );
	} );

	it( "without a portable directory or an AppImage, cseLogs writes beside the executable", () => {
		const shell = Boot( true, {}, [] );

		shell.fail( new Error( "exe" ) );
		expect( readFileSync( join( shell.directory, "Logs", "main.log" ), "utf8" ) )
			.toContain( "uncaught: Error: exe" );
		expect( shell.exits ).toEqual( [1] );
	} );

	it( "a profile keeps main.log in that profile and not beside the executable", () => {
		const portable = mkdtempSync( join( tmpdir(), "cse-shell-portable-" ) );
		const profile = mkdtempSync( join( tmpdir(), "cse-shell-profile-" ) );

		kept.push( portable, profile );
		const shell = Boot(
			true,
			{ PORTABLE_EXECUTABLE_DIR: portable },
			["--cse-profile", profile],
		);

		shell.fail( new Error( "profile" ) );
		expect( shell.userData() ).toBe( resolve( profile ) );
		expect( readFileSync( join( profile, "logs", "main.log" ), "utf8" ) )
			.toContain( "uncaught: Error: profile" );
		expect( existsSync( join( portable, "Logs", "main.log" ) ) ).toBe( false );
		expect( shell.exits ).toEqual( [1] );
	} );

	it( "still exits when Logs cannot be created and leaves the console quiet", () => {
		const portable = mkdtempSync( join( tmpdir(), "cse-shell-blocked-" ) );

		kept.push( portable );
		writeFileSync( join( portable, "Logs" ), "blocked" );
		const shell = Boot( true, { PORTABLE_EXECUTABLE_DIR: portable }, [] );

		expect( () => shell.fail( new Error( "blocked" ) ) ).not.toThrow();
		expect( shell.exits ).toEqual( [1] );
		expect( readFileSync( join( portable, "Logs" ), "utf8" ) ).toBe( "blocked" );
		expect( existsSync( join( portable, "Logs", "main.log" ) ) ).toBe( false );
		expect( shell.reported ).not.toHaveBeenCalled();
	} );

	it( "a shell without cseLogs and without a profile creates no main.log", () => {
		const portable = mkdtempSync( join( tmpdir(), "cse-shell-quiet-" ) );

		kept.push( portable );
		const shell = Boot( false, { PORTABLE_EXECUTABLE_DIR: portable }, [] );

		shell.fail( new Error( "quiet" ) );
		expect( existsSync( join( portable, "Logs" ) ) ).toBe( false );
		expect( existsSync( join( shell.userData(), "logs", "main.log" ) ) )
			.toBe( false );
		expect( shell.exits ).toEqual( [1] );
	} );
} );
