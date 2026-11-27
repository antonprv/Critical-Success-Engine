// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/**
 * File types on Linux, for the current user (no root): a desktop entry
 * (`~/.local/share/applications/<AppId>.desktop`) says the program opens
 * their MIME types, a MIME package (`~/.local/share/mime/packages/<AppId>.xml`)
 * says which file names have them; then the system's databases are updated
 * and the program made the types' default. The freedesktop.org way, which
 * GNOME, KDE and the others follow.
 */

/** A file type on Linux. */
export interface FLinuxFileType {
	/** With its dot: ".cstables". */
	Extension: string;
	Description: string;
	/** Its MIME type ("application/x-cstables" when not given). */
	MimeType?: string;
}

export interface FLinuxRegistration {
	/** Names the desktop entry and the MIME package. */
	AppId: string;
	/** What the menus call the program (AppId when not given). */
	Name?: string;
	/** The program to run: an AppImage's own path, not the mounted copy. */
	Executable: string;
	Types: readonly FLinuxFileType[];
}

/** What registering touches (tests replace it). */
export interface FLinuxDesktop {
	/** $XDG_DATA_HOME, else ~/.local/share. */
	DataHome: string;
	Read( path: string ): string | null;
	Write( path: string, text: string ): void;
	/** Runs a tool of the system; one that isn't installed is skipped. */
	Run( command: string, args: string[] ): Promise<void>;
}

/** The current user's desktop. */
export function UserDesktop(
	env: NodeJS.ProcessEnv = process.env,
): FLinuxDesktop {
	return {
		DataHome: env["XDG_DATA_HOME"] || join( homedir(), ".local", "share" ),
		Read: ( path ) => ( existsSync( path )
			? readFileSync( path, "utf8" )
			: null ),
		Write: ( path, text ) => {
			mkdirSync( dirname( path ), { recursive: true } );
			writeFileSync( path, text );
		},
		Run: ( command, args ) => new Promise( ( done ) => {
			// a missing tool (a minimal system) or its failure: the files
			// are written, the desktop picks them up on its next scan
			execFile( command, args, () => done() );
		} ),
	};
}

/** A file type's MIME type. */
export const MimeType = ( type: FLinuxFileType ): string => type.MimeType
	?? `application/x-${ type.Extension.replace( /^\./, "" ).toLowerCase() }`;

/**
 * The program's path for the desktop entry: an AppImage runs from a mount
 * that is gone once it quits, the image itself is in $APPIMAGE.
 */
export function ExecutablePath(
	env: NodeJS.ProcessEnv = process.env,
	execPath: string = process.execPath,
): string {
	return env["APPIMAGE"] || execPath;
}

const Escape = ( text: string ): string => text
	.replaceAll( "&", "&amp;" )
	.replaceAll( "<", "&lt;" )
	.replaceAll( ">", "&gt;" )
	.replaceAll( "\"", "&quot;" );

/** The desktop entry: the program, the MIME types it opens. */
export function DesktopEntry( registration: FLinuxRegistration ): string {
	// the Exec key quotes its arguments; a quote, a backslash, a dollar or
	// a backquote inside them is escaped with a backslash
	const program = registration.Executable.replace( /["`$\\]/g, "\\$&" );

	return [
		"[Desktop Entry]",
		"Type=Application",
		`Name=${ registration.Name ?? registration.AppId }`,
		`Exec="${ program }" %F`,
		`MimeType=${ registration.Types.map( MimeType ).join( ";" ) };`,
		"Terminal=false",
		"Categories=Utility;",
		"",
	].join( "\n" );
}

const SharedMimeInfo = "http://www.freedesktop.org/standards/shared-mime-info";

/** The MIME package: each type, its description, its file names. */
export function MimePackage( registration: FLinuxRegistration ): string {
	const types = registration.Types.map( ( type ) => [
		`\t<mime-type type="${ Escape( MimeType( type ) ) }">`,
		`\t\t<comment>${ Escape( type.Description ) }</comment>`,
		`\t\t<glob pattern="*${ Escape( type.Extension.toLowerCase() ) }"/>`,
		"\t</mime-type>",
	].join( "\n" ) );

	return [
		"<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
		`<mime-info xmlns="${ SharedMimeInfo }">`,
		...types,
		"</mime-info>",
		"",
	].join( "\n" );
}

const Paths = ( desktop: FLinuxDesktop, id: string ) => ( {
	Applications: join( desktop.DataHome, "applications" ),
	Entry: join( desktop.DataHome, "applications", `${ id }.desktop` ),
	Mime: join( desktop.DataHome, "mime" ),
	Package: join( desktop.DataHome, "mime", "packages", `${ id }.xml` ),
} );

/** Writes the entry and the package, updates the databases, sets defaults. */
export async function RegisterLinuxFileTypes(
	registration: FLinuxRegistration,
	desktop: FLinuxDesktop = UserDesktop(),
): Promise<void> {
	const paths = Paths( desktop, registration.AppId );

	desktop.Write( paths.Entry, DesktopEntry( registration ) );
	desktop.Write( paths.Package, MimePackage( registration ) );
	await desktop.Run( "update-mime-database", [ paths.Mime ] );
	await desktop.Run( "update-desktop-database", [ paths.Applications ] );
	await desktop.Run( "xdg-mime", [
		"default",
		`${ registration.AppId }.desktop`,
		...registration.Types.map( MimeType ),
	] );
}

/**
 * Whether this program's entry and package are there and name this
 * executable and these types.
 */
export function AreLinuxFileTypesRegistered(
	registration: FLinuxRegistration,
	desktop: FLinuxDesktop = UserDesktop(),
): boolean {
	const paths = Paths( desktop, registration.AppId );

	return desktop.Read( paths.Entry ) === DesktopEntry( registration )
		&& desktop.Read( paths.Package ) === MimePackage( registration );
}

/** @deprecated Use FLinuxFileType. */
export type { FLinuxFileType as LinuxFileType };

/** @deprecated Use FLinuxRegistration. */
export type { FLinuxRegistration as LinuxRegistration };

/** @deprecated Use FLinuxDesktop. */
export type { FLinuxDesktop as LinuxDesktop };
