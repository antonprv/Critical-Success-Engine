// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import type {
	FProjectLogMetadata,
} from "../Source/Logging/ProjectLogMetadata.ts";

export interface FProjectLogRecord extends FProjectLogMetadata {
	Sequence: number;
	Time: string;
	Severity: "Debug" | "Info" | "Warning" | "Error";
	Category: string;
	Message: string;
	Project: string;
	Session?: string;
}

/** One JSON line per record, and never more than this many bytes. */
export const ProjectLogBytes = 262144;

/** Active file plus two older snapshots. */
export const ProjectLogGenerations = 3;

export type TProjectLogStem = "Server" | "Editor" | "Build" | "Game";

/** Generation 0 is the active project log. Older snapshots use 1 and 2. */
export function ProjectLogGenerationPath(
	projectDirectory: string,
	stem: TProjectLogStem,
	generation: number,
): string {
	const name = generation === 0
		? `${ stem }.log`
		: `${ stem }.${ String( generation ) }.log`;

	return join( projectDirectory, "Saved", "Logs", name );
}

function ProjectLogLine( record: FProjectLogRecord ): string {
	return JSON.stringify( {
		Sequence: record.Sequence,
		Time: record.Time,
		Severity: record.Severity,
		Category: record.Category,
		Message: record.Message,
		Project: record.Project,
		Session: record.Session,
		Origin: record.Origin,
		SourceFile: record.SourceFile,
		SourceLine: record.SourceLine,
		Stack: record.Stack,
	} );
}

/** Keeps the newest lines that fit in the bounded project log. */
export function FormatProjectLog(
	records: readonly FProjectLogRecord[],
): string {
	const lines: string[] = [];
	let bytes = 0;

	for ( let index = records.length - 1; index >= 0; index -= 1 ) {
		const line = `${ ProjectLogLine( records[index]! ) }\n`;

		bytes += Buffer.byteLength( line );
		if ( bytes > ProjectLogBytes ) {
			break;
		}
		lines.push( line );
	}
	return lines.reverse().join( "" );
}

/**
 * Writes the current records to the active project log. A different snapshot
 * first rotates the previous snapshots. The same text is left in place.
 */
export function WriteProjectLog(
	projectDirectory: string,
	stem: TProjectLogStem,
	records: readonly FProjectLogRecord[],
): void {
	const path = ProjectLogGenerationPath( projectDirectory, stem, 0 );
	const text = FormatProjectLog( records );

	mkdirSync( dirname( path ), { recursive: true } );
	if ( existsSync( path ) && !statSync( path ).isFile() ) {
		writeFileSync( path, text, "utf8" );

		return;
	}
	if ( existsSync( path ) && readFileSync( path, "utf8" ) === text ) {
		return;
	}
	const temporary = `${ path }.tmp`;

	try {
		writeFileSync( temporary, text, "utf8" );
		if ( existsSync( path ) ) {
			RotateProjectLog( projectDirectory, stem );
		}
		renameSync( temporary, path );
	}
	catch ( error ) {
		rmSync( temporary, { force: true } );
		throw error;
	}
}

function RotateProjectLog(
	projectDirectory: string,
	stem: TProjectLogStem,
): void {
	const oldest = ProjectLogGenerations - 1;
	const oldestPath = ProjectLogGenerationPath(
		projectDirectory,
		stem,
		oldest,
	);

	if ( existsSync( oldestPath ) ) {
		rmSync( oldestPath );
	}
	for ( let generation = oldest; generation > 0; generation -= 1 ) {
		const from = ProjectLogGenerationPath(
			projectDirectory,
			stem,
			generation - 1,
		);
		const to = ProjectLogGenerationPath(
			projectDirectory,
			stem,
			generation,
		);

		if ( existsSync( from ) ) {
			renameSync( from, to );
		}
	}
}
