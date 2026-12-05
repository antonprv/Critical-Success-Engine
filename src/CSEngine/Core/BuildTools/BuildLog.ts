// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
	ProjectLogGenerationPath, WriteProjectLog, type FProjectLogRecord,
} from "./ProjectLogFile.ts";

/** Serializes rotation across Vite builds and the project's dev server. */
export function WriteBuildLog(
	directory: string, records: readonly FProjectLogRecord[],
): void {
	const logs = dirname( ProjectLogGenerationPath( directory, "Build", 0 ) );
	mkdirSync( logs, { recursive: true } );
	const lock = new DatabaseSync( join( logs, ".build-log-lock.sqlite" ), {
		timeout: 2000,
	} );

	// An empty SQLite database supplies an OS lock. Closing the connection
	// or exiting the process releases it without an orphan lock file protocol.
	try {
		lock.exec( "BEGIN IMMEDIATE" );
		WriteProjectLog( directory, "Build", records );
	}
	finally {
		lock.close();
	}
}
