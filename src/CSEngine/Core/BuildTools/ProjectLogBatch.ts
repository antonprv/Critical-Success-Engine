// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Buffer } from "node:buffer";
import {
	ProjectLogMetadataKeys,
	ReadProjectLogMetadata,
} from "../Source/Logging/ProjectLogMetadata.ts";
import {
	ProjectLogMaxBatch, ProjectLogMaxBody,
} from "../Source/Logging/ProjectLogLimits.ts";
import type { FProjectLogRecord } from "./ProjectLogFile.ts";

/**
 * Sender-owned fields only; project, sequence and session belong to the sink.
 */
export type FProjectLogInput = Omit<
	FProjectLogRecord,
	"Sequence" | "Project" | "Session"
>;

const Severities = new Set( ["Debug", "Info", "Warning", "Error"] );
const Controls = /[\u0000-\u001F\u007F]/u;
const RecordKeys = ["Time", "Severity", "Category", "Message"];
const AllowedRecordKeys = new Set<string>(
	[...RecordKeys, ...ProjectLogMetadataKeys],
);

function ValidText( value: unknown, max: number ): value is string {
	return typeof value === "string"
		&& value.length > 0
		&& value.length <= max
		&& !Controls.test( value );
}


/** Decode an entire bounded batch before any sink or receipt is mutated. */
export function DecodeProjectLogBatch(
	body: string,
): { Status: 400 | 413; } | { Records: FProjectLogInput[]; } {
	if ( Buffer.byteLength( body, "utf8" ) > ProjectLogMaxBody ) {
		return { Status: 413 };
	}
	let parsed: unknown;

	try {
		parsed = JSON.parse( body );
	} catch {
		return { Status: 400 };
	}
	if ( !parsed || typeof parsed !== "object" || Array.isArray( parsed )
		|| Object.keys( parsed ).length !== 1
		|| !Object.hasOwn( parsed, "records" ) ) {
		return { Status: 400 };
	}
	const batch = ( parsed as { records?: unknown; } ).records;

	if ( !Array.isArray( batch ) || batch.length < 1
		|| batch.length > ProjectLogMaxBatch ) {
		return { Status: 400 };
	}
	const accepted: FProjectLogInput[] = [];

	for ( const item of batch ) {
		if ( !item || typeof item !== "object" || Array.isArray( item ) ) {
			return { Status: 400 };
		}
		const record = item as Record<string, unknown>;
		const keys = Object.keys( record );

		if ( keys.some( key => !AllowedRecordKeys.has( key ) )
			|| RecordKeys.some( key => !Object.hasOwn( record, key ) ) ) {
			return { Status: 400 };
		}
		if ( !ValidText( record["Time"], 40 )
			|| typeof record["Severity"] !== "string"
			|| !Severities.has( record["Severity"] )
			|| !ValidText( record["Category"], 64 )
			|| !ValidText( record["Message"], 1024 ) ) {
			return { Status: 400 };
		}
		const metadata = ReadProjectLogMetadata( record );

		if ( metadata === null ) {
			return { Status: 400 };
		}
		accepted.push( {
			Time: record["Time"],
			Severity: record["Severity"] as FProjectLogInput["Severity"],
			Category: record["Category"],
			Message: record["Message"],
			...metadata,
		} );
	}
	return { Records: accepted };
}
