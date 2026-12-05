// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { resolve } from "node:path";
import { WriteBuildLog } from "./BuildLog.ts";
import type { FProjectLogRecord } from "./ProjectLogFile.ts";
import type { FScriptsBuildResult } from "./ScriptsDevBuild.ts";

const MaxOutputCharacters = 65536;
const MaxMessageCharacters = 4096;
const MaxLinesPerStream = 64;

function CompilerSeverity( line: string ): FProjectLogRecord["Severity"] {
	if ( /(?:^|:\s*)error\b/iu.test( line ) ) {
		return "Error";
	}
	return /(?:^|:\s*)warning\b/iu.test( line ) ? "Warning" : "Info";
}

/** Record one completed managed build attempt, including its output tail. */
export function WriteManagedBuildLog(
	directory: string,
	project: string,
	message: string,
	errors: string | null,
	result?: FScriptsBuildResult,
): void {
	const records: FProjectLogRecord[] = [];
	const time = new Date().toISOString();
	const projectFile = resolve( directory, project );
	const record = (
		severity: FProjectLogRecord["Severity"], category: string, text: string,
	): void => {
		records.push( {
			Sequence: records.length + 1, Time: time, Severity: severity,
			Category: category, Message: text.slice( 0, MaxMessageCharacters ),
			Project: projectFile,
		} );
	};

	for ( const stream of ["stdout", "stderr"] as const ) {
		const lines = result?.[stream]?.slice( -MaxOutputCharacters )
			.split( /\r?\n/u )
			.map( line => line.trim() )
			.filter( Boolean ) ?? [];
		const category = `ManagedBuild.${ stream }`;

		for ( const line of lines.slice( -MaxLinesPerStream ) ) {
			record( CompilerSeverity( line ), category, line );
		}
	}
	record( errors === null ? "Info" : "Error", "ManagedBuild", errors === null
		? message : `${ message }\n${ errors }` );
	WriteBuildLog( directory, records );
}
