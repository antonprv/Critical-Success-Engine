// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ProjectLogMaxRecords } from "./ProjectLogLimits.ts";

/**
 * Optional fields shared by the runtime sender, project sink and Desktop
 * reader.
 */
export interface FProjectLogMetadata {
	Origin?: "CSharp" | "NativePhysics";
	SourceFile?: string;
	SourceLine?: number;
	Stack?: string;
}

export const ProjectLogSourceChars = 512;
export const ProjectLogStackChars = 2048;
export const ProjectLogMetadataKeys = [
	"Origin",
	"SourceFile",
	"SourceLine",
	"Stack",
] as const;

/** 256 records, worst-case JSON escaping (six bytes per UTF-16 code unit),
 * plus space for field names, numbers, delimiters and the envelope. */
export const ProjectLogFeedBytes = ProjectLogMaxRecords * (
	6 * ( 40
		+ 64
		+ 1024
		+ 1024
		+ 36
		+ ProjectLogSourceChars
		+ ProjectLogStackChars ) + 512
) + 128;

export function ReadProjectLogMetadata(
	record: Record<string, unknown>,
): FProjectLogMetadata | null {
	const file = record["SourceFile"];
	const line = record["SourceLine"];
	const stack = record["Stack"];
	const hasFile = Object.hasOwn( record, "SourceFile" );
	const hasLine = Object.hasOwn( record, "SourceLine" );
	const hasStack = Object.hasOwn( record, "Stack" );
	const result: FProjectLogMetadata = {};

	if ( Object.hasOwn( record, "Origin" ) ) {
		const origin = record["Origin"];

		if ( origin !== "CSharp" && origin !== "NativePhysics" ) {
			return null;
		}
		result.Origin = origin;
	}

	if ( hasFile || hasLine ) {
		if ( !hasFile || !hasLine || typeof file !== "string"
		|| file.length === 0
			|| file.length > ProjectLogSourceChars
			|| /[\u0000-\u001F\u007F]/u.test( file )
			|| typeof line !== "number" || !Number.isSafeInteger( line )
			|| line < 1 ) {
			return null;
		}
		result.SourceFile = file;
		result.SourceLine = line;
	}
	if ( hasStack ) {
		if ( typeof stack !== "string" || stack.length === 0
		|| stack.length > ProjectLogStackChars
			|| /[\u0000-\u0008\u000B-\u001F\u007F]/u.test(
				stack,
			) ) {
			return null;
		}
		result.Stack = stack;
	}
	return result;
}
