// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** One native physics line, ready for the project log. */
export interface FPhysicsHostLogRecord {
	Time: string;
	Severity: "Debug" | "Info" | "Warning" | "Error";
	Category: "Physics";
	Message: string;
}

const Line = /^\[([^\]]{1,40})\] \[(Debug|Info|Warning|Error)\] ([\s\S]+)$/u;

/**
 * Turns one logger line into a physics record. The utility process
 * does not read a Play credential to do this.
 */
export function PhysicsHostLogRecord(
	line: string,
): FPhysicsHostLogRecord | undefined {
	const match = Line.exec( line );

	if ( match === null ) {
		return undefined;
	}
	const message = match[3]!
		.replace( /[\u0000-\u001F\u007F]/gu, " " )
		.trim()
		.slice( 0, 1024 );

	if ( message.length === 0 ) {
		return undefined;
	}

	return {
		Time: match[1]!,
		Severity: match[2] as FPhysicsHostLogRecord["Severity"],
		Category: "Physics",
		Message: message,
	};
}
