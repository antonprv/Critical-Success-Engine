// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	AreFileTypesRegistered,
	DesktopEntry,
	ExecutablePath,
	MimePackage,
	MimeType,
	RegisterFileTypes,
	UserDesktop,
	type LinuxDesktop,
} from "../Source/Index.ts";

const registration = {
	AppId: "com.criticalsuccess.tableeditor",
	Name: "Table Editor",
	Executable: "/home/me/Apps/Table \"Editor\".AppImage",
	Types: [
		{ Extension: ".cstables", Description: "CSTables <table>" },
		{ Extension: ".Map", Description: "A map", MimeType: "text/x-map" },
	],
};

let home = "";

beforeEach( () => {
	home = mkdtempSync( join( tmpdir(), "cse-desktop-" ) );
} );
afterEach( () => rmSync( home, { recursive: true, force: true } ) );

/** The user's desktop in a folder; the system's tools recorded, not run. */
function Desktop(): LinuxDesktop & { Ran: string[][]; } {
	const real = UserDesktop( { XDG_DATA_HOME: home } );
	const ran: string[][] = [];

	return {
		...real,
		Ran: ran,
		Run: async ( command, args ) => {
			ran.push( [ command, ...args ] );
		},
	};
}

describe( "file types on Linux", () => {
	it( "are a desktop entry and a MIME package of the program", () => {
		expect( DesktopEntry( registration ) ).toBe( [
			"[Desktop Entry]",
			"Type=Application",
			"Name=Table Editor",
			"Exec=\"/home/me/Apps/Table \\\"Editor\\\".AppImage\" %F",
			"MimeType=application/x-cstables;text/x-map;",
			"Terminal=false",
			"Categories=Utility;",
			"",
		].join( "\n" ) );
		const xml = MimePackage( registration );

		expect( xml )
			.toContain( "<mime-type type=\"application/x-cstables\">" );
		expect( xml ).toContain( "<comment>CSTables &lt;table&gt;</comment>" );
		expect( xml ).toContain( "<glob pattern=\"*.cstables\"/>" );
		expect( xml ).toContain( "<glob pattern=\"*.map\"/>" );
		expect( MimeType( { Extension: ".CSTables", Description: "" } ) )
			.toBe( "application/x-cstables" );
		// no name: the menus show the id
		const { AppId, Executable, Types } = registration;

		expect( DesktopEntry( { AppId, Executable, Types } ) )
			.toContain( "Name=com.criticalsuccess.tableeditor\n" );
	} );

	it(
		"are written for the user, the databases updated, the program made "
			+ "their default",
		async () => {
			const desktop = Desktop();

			expect( await AreFileTypesRegistered(
				registration,
				"linux",
				undefined,
				desktop,
			) ).toBe( false );
			expect( await RegisterFileTypes(
				registration,
				"linux",
				undefined,
				desktop,
			) ).toBe( true );
			const entry = join(
				home,
				"applications",
				"com.criticalsuccess.tableeditor.desktop",
			);

			expect( readFileSync( entry, "utf8" ) )
				.toBe( DesktopEntry( registration ) );
			expect( desktop.Ran ).toEqual( [
				[ "update-mime-database", join( home, "mime" ) ],
				[ "update-desktop-database", join( home, "applications" ) ],
				[
					"xdg-mime",
					"default",
					"com.criticalsuccess.tableeditor.desktop",
					"application/x-cstables",
					"text/x-map",
				],
			] );
			expect( await AreFileTypesRegistered(
				registration,
				"linux",
				undefined,
				desktop,
			) ).toBe( true );
			// moved: the entry names another executable
			expect( await AreFileTypesRegistered(
				{ ...registration, Executable: "/elsewhere" },
				"linux",
				undefined,
				desktop,
			) ).toBe( false );
		},
	);

	it( "live in $XDG_DATA_HOME, else ~/.local/share", () => {
		expect( UserDesktop( {} ).DataHome )
			.toBe( join( homedir(), ".local", "share" ) );
		expect( UserDesktop( { XDG_DATA_HOME: "" } ).DataHome )
			.toBe( join( homedir(), ".local", "share" ) );
		expect( UserDesktop( { XDG_DATA_HOME: home } ).DataHome ).toBe( home );
	} );

	it( "skip a tool the system doesn't have", async () => {
		const desktop = UserDesktop( { XDG_DATA_HOME: home } );

		await expect( desktop.Run( "cse-no-such-tool-ever", [] ) )
			.resolves.toBeUndefined();
		expect( desktop.Read( join( home, "none" ) ) ).toBeNull();
	} );

	it( "name an AppImage's own file, not its mount", () => {
		expect( ExecutablePath( { APPIMAGE: "/a/T.AppImage" }, "/tmp/.mount" ) )
			.toBe( "/a/T.AppImage" );
		expect( ExecutablePath( {}, "/opt/t/t" ) ).toBe( "/opt/t/t" );
		vi.stubEnv( "APPIMAGE", "" );
		expect( ExecutablePath() ).toBe( process.execPath );
	} );
} );
