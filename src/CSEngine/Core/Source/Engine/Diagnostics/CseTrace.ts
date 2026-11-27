// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Decode, Encode } from "@cse/datastream";
import type { FThreadTrace } from "./Trace";

/** The extension of the profiler's files. */
export const TraceExtension = ".csetrace";

export const TraceFormat = 1;

/**
 * A garbage collection, from the browser's DevTools (the desktop shell, the
 * perf stand).
 */
export interface FGcEvent {
	Thread: string;
	/** Epoch milliseconds. */
	Start: number;
	Ms: number;
	/**
	 * "Minor" (Scavenge), "Major" (Mark-Compact), or what the browser calls it.
	 */
	Kind: string;
	HeapBefore: number;
	HeapAfter: number;
}

/** What a collection threw away: where it was made, and how much of it. */
export interface FCollectedSite {
	Thread: string;
	/** The function and its place (file:line). */
	Site: string;
	Bytes: number;
	Count: number;
}

/** A page resource entry from the browser's timing buffer. */
export interface FResourceLoad {
	Url: string;
	Initiator: string;
	/** Epoch milliseconds; may precede the trace. */
	Start: number;
	/** Null when the browser did not provide a usable duration. */
	Ms: number | null;
	TransferBytes: number;
	DecodedBytes: number;
}

/** What the host saw from outside the page: collections and what they took. */
export interface FHostTrace {
	Gc: FGcEvent[];
	Collected: FCollectedSite[];
	/**
	 * A confirmed Chromium monotonic timestamp matched to the page's epoch
	 * clock.
	 */
	Clock?: { TraceUs: number; EpochMs: number; };
	/**
	 * Raw DevTools sampling profiles; optional in recordings made without CPU
	 * sampling.
	 */
	Cpu?: FCpuSampleProfile[];
}

/**
 * A DevTools CPU profile retains generated URLs and zero-based source
 * coordinates.
 */
export interface FCpuSampleProfile {
	Thread: string;
	Profile: {
		startTime: number;
		endTime: number;
		nodes: {
			id: number;
			callFrame: {
				functionName: string;
				url: string;
				lineNumber: number;
				columnNumber: number;
			};
			children?: number[];
		}[];
		samples?: number[];
		timeDeltas?: number[];
	};
}

/** One recording, as the profiler opens it. */
export interface FCseTraceFile {
	Format: number;
	Kind: "csetrace";
	/** What was recorded (the project, the scene). */
	Title: string;
	/** Epoch milliseconds. */
	Started: number;
	Ended: number;
	Threads: FThreadTrace[];
	Bookmarks: { At: number; Name: string; }[];
	/** Buffered page requests, including those before the trace began. */
	Resources?: FResourceLoad[];
	Host: FHostTrace | null;
}

/**
 * How a thread's events lie in the file: numbers (text), or the raw
 * little-endian doubles (binary).
 */
type FStoredThread = Omit<FThreadTrace, "Events">
	& { Events: number[] | Uint8Array; };

/**
 * The file's bytes: readable JSON in a dev build, MessagePack (the events as
 * raw doubles) in a release one - the engine's rule for files.
 */
export function EncodeTrace( file: FCseTraceFile, binary: boolean ): Uint8Array {
	const threads: FStoredThread[] = file.Threads.map( ( thread ) => ( {
		...thread,
		Events: binary
			? new Uint8Array(
				thread.Events.buffer,
				thread.Events.byteOffset,
				thread.Events.byteLength,
			)
			: Array.from( thread.Events ),
	} ) );
	const stored = { ...file, Threads: threads };

	return binary
		? Encode( stored )
		: new TextEncoder().encode( JSON.stringify( stored ) );
}

/** Reads a file of either form (JSON starts with `{`). */
export function DecodeTrace( bytes: Uint8Array ): FCseTraceFile {
	const stored = ( bytes[0] === 0x7b
		? JSON.parse( new TextDecoder().decode( bytes ) )
		: Decode( bytes ) ) as Omit<FCseTraceFile, "Threads">
			& { Threads: FStoredThread[]; };

	if ( stored.Kind !== "csetrace" ) {
		throw new Error( "not a profiler trace (.csetrace)" );
	}
	if ( stored.Format > TraceFormat ) {
		throw new Error(
			`a trace of a newer format (${ stored.Format }): update the `
				+ "profiler",
		);
	}
	return {
		...stored,
		Threads: stored.Threads.map( ( thread ) => ( {
			...thread,
			Events: thread.Events instanceof Uint8Array
				? new Float64Array( thread.Events.slice().buffer )
				: Float64Array.from( thread.Events ),
		} ) ),
	};
}

/** @deprecated Use FGcEvent. */
export type { FGcEvent as GcEvent };

/** @deprecated Use FCollectedSite. */
export type { FCollectedSite as CollectedSite };

/** @deprecated Use FResourceLoad. */
export type { FResourceLoad as ResourceLoad };

/** @deprecated Use FHostTrace. */
export type { FHostTrace as HostTrace };

/** @deprecated Use FCpuSampleProfile. */
export type { FCpuSampleProfile as CpuSampleProfile };

/** @deprecated Use FCseTraceFile. */
export type { FCseTraceFile as CseTraceFile };
