// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

/** The project server's own log feed. Not the shared 4790 receiver. */
export const ProjectLogRoute = "/__cse/logs";

export interface FProjectLogRecord {
	Sequence: number;
	Time: string;
	Severity: "Debug" | "Info" | "Warning" | "Error";
	Category: string;
	Message: string;
	Project: string;
}

type TLogResponse = Pick<
	ServerResponse,
	"statusCode" | "setHeader" | "end"
>;

function ReadLogCursor( raw: string | null ): number | null {
	if ( raw === null ) {
		return 0;
	}
	if ( !/^(?:0|[1-9]\d*)$/u.test( raw ) ) {
		return null;
	}
	const value = Number( raw );

	if ( !Number.isSafeInteger( value ) || String( value ) !== raw ) {
		return null;
	}

	return value;
}

function StartupRecord( projectFile: string ): FProjectLogRecord {
	return {
		Sequence: 1,
		Time: new Date().toISOString(),
		Severity: "Info",
		Category: "Server",
		Message: "Project server ready",
		Project: projectFile,
	};
}

/** Answers GET /__cse/logs from the records this process already stored. */
export function HandleProjectLog(
	request: Pick<IncomingMessage, "method" | "url">,
	response: TLogResponse,
	records: readonly FProjectLogRecord[],
): void {
	if ( request.method !== "GET" ) {
		response.statusCode = 405;
		response.end();

		return;
	}
	const after = ReadLogCursor(
		new URL( request.url ?? "", "http://127.0.0.1" )
			.searchParams.get( "after" ),
	);

	if ( after === null ) {
		response.statusCode = 400;
		response.end();

		return;
	}
	response.statusCode = 200;
	response.setHeader(
		"Content-Type",
		"application/json; charset=utf-8",
	);
	response.end( JSON.stringify( {
		records: records.filter(
			( record ) => record.Sequence > after,
		),
	} ) );
}

/** One memory log for the Vite process serving this descriptor. */
export function ProjectLogPlugin( projectFile: string ): Plugin {
	const records: FProjectLogRecord[] = [];
	let started = false;

	return {
		name: "cse-project-log",

		configureServer( server ) {
			if ( !started ) {
				records.push( StartupRecord( projectFile ) );
				started = true;
			}
			server.middlewares.use(
				ProjectLogRoute,
				( request, response ) => {
					HandleProjectLog( request, response, records );
				},
			);
		},
	};
}
