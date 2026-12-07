// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import {
	ProjectLogMetadataKeys,
	ReadProjectLogMetadata,
} from "../Source/Logging/ProjectLogMetadata.ts";
import {
	ProjectLogGenerationPath,
	ProjectLogGenerations as ProjectServerLogGenerations,
	WriteProjectLog,
	type FProjectLogRecord,
} from "./ProjectLogFile.ts";
import {
	CSProjectLogSessions, ProjectLogBatchHeader, ProjectLogSessionHeader,
	ProjectLogSessionsRoute,
} from "./ProjectLogSessions.ts";

export {
	FormatProjectLog as FormatProjectServerLog,
	ProjectLogBytes as ProjectServerLogBytes,
	ProjectLogGenerations as ProjectServerLogGenerations,
	type FProjectLogRecord,
} from "./ProjectLogFile.ts";

/** The project server's own log feed. Not the shared 4790 receiver. */
export const ProjectLogRoute = "/__cse/logs";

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

const Severities = new Set( ["Debug", "Info", "Warning", "Error"] );
const Controls = /[\u0000-\u001F\u007F]/u;
const MaxRecords = 256;
const MaxBatch = 64;
const MaxBody = 65536;
const RecordKeys = ["Time", "Severity", "Category", "Message"];
const AllowedRecordKeys = new Set<string>(
	[...RecordKeys, ...ProjectLogMetadataKeys],
);

interface FLogIntake {
	headers?: Record<string, string | string[] | undefined>;
	body?: unknown;
	on?: (
		event: string,
		listener: ( chunk?: Buffer | string ) => void,
	) => void;
}

interface FLogCursor {
	sequence: number;
	dropped: number;
}

/** Answers GET /__cse/logs from the records this process already stored. */
export function HandleProjectLog(
	request: Pick<IncomingMessage, "method" | "url">,
	response: TLogResponse,
	records: readonly FProjectLogRecord[],
	dropped: number,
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
		dropped,
	} ) );
}

function Header( request: FLogIntake, name: string ): string | undefined {
	const value = request.headers?.[name];

	if ( Array.isArray( value ) ) {
		return value[0];
	}

	return typeof value === "string" ? value : undefined;
}

/** A browser page on another host must not append to this project. */
function ForeignOrigin( request: FLogIntake ): boolean {
	const origin = Header( request, "origin" );

	if ( origin === undefined ) {
		return false;
	}
	const host = Header( request, "host" );

	if ( host === undefined ) {
		return true;
	}
	try {
		return new URL( origin ).host !== host;
	} catch {
		return true;
	}
}

function ValidText( value: unknown, max: number ): value is string {
	return typeof value === "string"
		&& value.length > 0
		&& value.length <= max
		&& !Controls.test( value );
}

/** Validates one same-origin batch and appends it. Returns the status. */
function AppendProjectLogBatch(
	records: FProjectLogRecord[],
	projectFile: string,
	body: string,
	cursor: FLogCursor,
	session: string | undefined,
): number {
	let parsed: unknown;

	try {
		parsed = JSON.parse( body );
	} catch {
		return 400;
	}
	if ( !parsed || typeof parsed !== "object" || Array.isArray( parsed ) ) {
		return 400;
	}
	const batch = ( parsed as { records?: unknown; } ).records;

	if ( !Array.isArray( batch )
		|| batch.length < 1
		|| batch.length > MaxBatch ) {
		return 400;
	}
	const accepted: FProjectLogRecord[] = [];

	for ( const item of batch ) {
		if ( !item || typeof item !== "object" || Array.isArray( item ) ) {
			return 400;
		}
		const record = item as Record<string, unknown>;
		const keys = Object.keys( record );

		if ( keys.some( key => !AllowedRecordKeys.has( key ) )
			|| RecordKeys.some( ( key ) => !Object.hasOwn( record, key ) ) ) {
			return 400;
		}
		if ( !ValidText( record["Time"], 40 )
			|| typeof record["Severity"] !== "string"
			|| !Severities.has( record["Severity"] )
			|| !ValidText( record["Category"], 64 )
			|| !ValidText( record["Message"], 1024 ) ) {
			return 400;
		}
		const metadata = ReadProjectLogMetadata( record );

		if ( metadata === null ) {
			return 400;
		}
		accepted.push( {
			Sequence: 0,
			Time: record["Time"],
			Severity: record["Severity"] as FProjectLogRecord["Severity"],
			Category: record["Category"],
			Message: record["Message"],
			Project: projectFile,
			...metadata,
			...( session === undefined ? {} : { Session: session } ),
		} );
	}
	for ( const record of accepted ) {
		record.Sequence = cursor.sequence;
		cursor.sequence += 1;
		records.push( record );
		if ( records.length > MaxRecords ) {
			records.shift();
			cursor.dropped += 1;
		}
	}

	return 204;
}

function ReadLimited(
	request: FLogIntake,
	done: ( text: string, overflow: boolean ) => void,
): void {
	if ( typeof request.body === "string" ) {
		done( request.body, request.body.length > MaxBody );

		return;
	}
	if ( typeof request.on !== "function" ) {
		done( "", false );

		return;
	}
	const chunks: Buffer[] = [];
	let size = 0;
	let overflow = false;

	request.on( "data", ( chunk?: Buffer | string ) => {
		const bytes = typeof chunk === "string"
			? Buffer.from( chunk )
			: chunk ?? Buffer.alloc( 0 );

		size += bytes.length;
		if ( size > MaxBody ) {
			overflow = true;

			return;
		}
		chunks.push( bytes );
	} );
	request.on( "end", () => {
		done(
			overflow ? "" : Buffer.concat( chunks ).toString( "utf8" ),
			overflow,
		);
	} );
}

function DeliverProjectLog(
	request: FLogIntake & Pick<IncomingMessage, "method" | "url">,
	response: TLogResponse,
	records: FProjectLogRecord[],
	projectFile: string,
	cursor: FLogCursor,
	projectDirectory: string | undefined,
	sessions: CSProjectLogSessions | undefined,
): void {
	if ( request.method !== "POST" ) {
		HandleProjectLog( request, response, records, cursor.dropped );

		return;
	}
	const token = Header( request, ProjectLogSessionHeader );
	const session = sessions ? sessions.Session( token ) : undefined;

	if ( ForeignOrigin( request ) || session === null
		|| ( !sessions && token !== undefined ) ) {
		response.statusCode = 403;
		response.end();

		return;
	}
	ReadLimited( request, ( text, overflow ) => {
		if ( sessions && sessions.Session( token ) !== session ) {
			response.statusCode = 403;
			response.end();
			return;
		}
		if ( overflow ) {
			response.statusCode = 413;
			response.end();

			return;
		}
		const batch = request.headers?.[ProjectLogBatchHeader];
		const receipt = batch === undefined ? undefined
			: sessions?.PrepareBatch( token, batch, text ) ?? { Status: 400 };

		if ( receipt && "Status" in receipt ) {
			response.statusCode = receipt.Status;
			response.end();
			return;
		}
		const saved = records.slice();
		const sequence = cursor.sequence;
		const dropped = cursor.dropped;
		const status = AppendProjectLogBatch(
			records,
			projectFile,
			text,
			cursor,
			session,
		);

		if ( status === 204 && projectDirectory !== undefined ) {
			try {
				WriteProjectLog(
					projectDirectory, "Game",
					records.filter( record => record.Sequence > 1 ),
				);
			}
			catch {
				records.splice( 0, records.length, ...saved );
				cursor.sequence = sequence;
				cursor.dropped = dropped;
				response.statusCode = 500;
				response.end();

				return;
			}
		}
		if ( status === 204 ) {
			receipt?.Commit();
		}
		response.statusCode = status;
		response.end();
	} );
}

/** Generation 0 is the active server log. Older snapshots use 1 and 2. */
export function ProjectServerLogGenerationPath(
	projectDirectory: string,
	generation: number,
): string {
	return ProjectLogGenerationPath( projectDirectory, "Server", generation );
}

/** The active server log. One bounded file under the project's Saved/Logs. */
export function ProjectServerLogPath( projectDirectory: string ): string {
	return ProjectServerLogGenerationPath( projectDirectory, 0 );
}

export function WriteProjectServerLog(
	projectDirectory: string,
	records: readonly FProjectLogRecord[],
): void {
	WriteProjectLog( projectDirectory, "Server", records );
}

function CollectProjectServerLogWarnings(
	text: string,
	allowed: readonly RegExp[],
	bad: string[],
): void {
	for ( const line of text.split( "\n" ) ) {
		if ( line.length === 0 ) {
			continue;
		}
		let parsed: unknown;

		try {
			parsed = JSON.parse( line );
		}
		catch {
			continue;
		}
		if ( !parsed
			|| typeof parsed !== "object"
			|| Array.isArray( parsed ) ) {
			continue;
		}
		const severity = ( parsed as { Severity?: unknown; } ).Severity;

		if ( severity !== "Warning" && severity !== "Error" ) {
			continue;
		}
		if ( allowed.some( ( pattern ) => pattern.test( line ) ) ) {
			continue;
		}
		bad.push( line );
	}
}

/** Warning and Error lines a dev check should still report. */
export function ReadProjectServerLogWarnings(
	projectDirectory: string,
	allowed: readonly RegExp[],
): string[] {
	return ReadLogWarnings( projectDirectory, "Server", allowed );
}

export function ReadProjectGameLogWarnings(
	projectDirectory: string,
	allowed: readonly RegExp[],
): string[] {
	return ReadLogWarnings( projectDirectory, "Game", allowed );
}

function ReadLogWarnings(
	projectDirectory: string,
	stem: "Server" | "Game",
	allowed: readonly RegExp[],
): string[] {
	const bad: string[] = [];

	for (
		let generation = ProjectServerLogGenerations - 1;
		generation >= 0;
		generation -= 1
	) {
		try {
			CollectProjectServerLogWarnings(
				readFileSync(
					ProjectLogGenerationPath(
						projectDirectory, stem, generation,
					),
					"utf8",
				),
				allowed,
				bad,
			);
		}
		catch {
			continue;
		}
	}

	return bad;
}

/** One memory log for the Vite process serving this descriptor. */
export function ProjectLogPlugin(
	projectFile: string,
	projectDirectory?: string,
	desktopKey?: string | CSProjectLogSessions,
): Plugin {
	const sessions = typeof desktopKey === "string"
		? new CSProjectLogSessions( desktopKey ) : desktopKey;
	const records: FProjectLogRecord[] = [];
	const cursor: FLogCursor = { sequence: 1, dropped: 0 };
	let started = false;
	const attach = ( server: {
		middlewares: {
			use: (
				route: string,
				handler: (
					request: IncomingMessage,
					response: ServerResponse,
				) => void,
			) => void;
		};
	} ): void => {
		if ( !started ) {
			records.push( StartupRecord( projectFile ) );
			cursor.sequence = 2;
			started = true;
			if ( projectDirectory !== undefined ) {
				WriteProjectServerLog( projectDirectory, records );
			}
		}
		if ( sessions ) {
			server.middlewares.use( ProjectLogSessionsRoute,
				( request, response ) => sessions.Handle( request, response ) );
		}
		server.middlewares.use(
			ProjectLogRoute,
			( request, response ) => {
				DeliverProjectLog(
					request,
					response,
					records,
					projectFile,
					cursor,
					projectDirectory,
					sessions,
				);
			},
		);
	};

	return {
		name: "cse-project-log",
		configureServer: attach,
		configurePreviewServer: attach,
	};
}
