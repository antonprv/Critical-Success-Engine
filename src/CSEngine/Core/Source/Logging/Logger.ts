// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ELogType } from "./LogType";
import {
	ProjectLogMaxBatch,
	ProjectLogMaxBody,
	ProjectLogMaxRecords,
} from "./ProjectLogLimits";
import {
	ProjectLogSourceChars,
	ProjectLogStackChars,
	type FProjectLogMetadata,
} from "./ProjectLogMetadata";
import { Trace } from "../Engine/Diagnostics/Trace";
import { WorkerScope } from "../Workers/Common/WorkerScope";

interface FBufferedLogLine extends FProjectLogMetadata {
	Line: string;
	Category: string;
}

export class CSLogger {
	private static readonly _projectLogUrl = "/__cse/logs";

	private static readonly _buffer: FBufferedLogLine[] = [];

	private static _projectLogSession: string | undefined;

	private static _hostSink: ( ( line: string ) => void ) | undefined;

	private static _pendingPost: Promise<boolean> | undefined;

	private static _producerId: string | undefined;

	private static _nextSequence = 1;

	private static _pendingBatch: {
		Body: string; Header: string; Count: number; Retryable?: boolean;
	} | undefined;

	private static _sealed = false;

	private static _dropped = 0;

	private static _dropReported = false;

	/** Matches ProjectLogPlugin MaxBatch. */
	private static readonly _maxBatch = ProjectLogMaxBatch;

	/** Matches ProjectLogPlugin MaxBody. */
	private static readonly _maxBody = ProjectLogMaxBody;

	private static _minimumByCategory = new Map<string, ELogType>();

	// Hosts that may post to the project log (`vite dev` serves it).
	private static readonly _localHostnames = new Set(
		["127.0.0.1", "localhost", "[::1]", "::1"],
	);

	/**
	 * Lines go to the sidecar only from a development build on this machine: a
	 * production build (also one served from localhost, as `vite preview` and
	 * the perf harness do) has no sidecar, and would only pile lines up.
	 */
	private static get ToSidecar(): boolean {
		return __DEV__
			&& CSLogger._localHostnames.has( self.location.hostname );
	}

	/**
	 * Reads the credential from the preview fragment, which is local to the
	 * page.
	 */
	public static InitializeProjectLogSession( fragment: string ): void {
		CSLogger._sealed = false;
		CSLogger._dropped = 0;
		CSLogger._dropReported = false;
		CSLogger._hostSink = undefined;
		const token = new URLSearchParams( fragment.slice( 1 ) )
			.get( "cse-log-session" );

		const session = CSLogger.ToSidecar
			&& CSLogger.IsSessionTokenInternal( token ) ? token : undefined;

		if ( session !== CSLogger._projectLogSession ) {
			if ( CSLogger._projectLogSession !== undefined ) {
				CSLogger._buffer.length = 0;
			}
			CSLogger._pendingBatch = undefined;
			CSLogger._producerId = undefined;
			CSLogger._nextSequence = 1;
			CSLogger._projectLogSession = session;
		}
	}

	/**
	 * Sends each kept line to the native physics parent. This does not
	 * read or attach a page Play credential.
	 */
	public static DeliverToHost(
		sink: ( ( line: string ) => void ) | undefined,
	): void {
		CSLogger._hostSink = sink;
	}

	/** Supplies the page's credential before a browser worker's engine init. */
	public static ConnectProjectLogWorker(
		worker: Pick<Worker, "postMessage">,
	): void {
		if ( CSLogger._projectLogSession !== undefined ) {
			worker.postMessage( {
				type: "cse-project-log-session",
				token: CSLogger._projectLogSession,
			} );
		}
	}

	/**
	 * Lowest level kept for one category. A Dev build starts at Debug. A Test
	 * or Prod build starts at Info, so Warning and Error stay available.
	 * Another category does not change Runtime. An empty category or a level
	 * outside `ELogType` is ignored.
	 */
	public static SetMinimumLevel( category: string, level: ELogType ): void {
		if ( !CSLogger.IsCategoryInternal( category ) ) {
			return;
		}
		if (
			level !== ELogType.Debug
			&& level !== ELogType.Info
			&& level !== ELogType.Warning
			&& level !== ELogType.Error
		) {
			return;
		}
		CSLogger._minimumByCategory.set( category, level );
	}

	/** Restores the build's own minimum for every category. */
	public static ClearMinimumLevels(): void {
		CSLogger._minimumByCategory.clear();
	}

	/**
	 * Managed messages carry host-supplied metadata, never a JS bridge frame.
	 */
	public static LogManaged(
		level: ELogType, message: string,
		source: FProjectLogMetadata & { Category?: string } = {},
	): void {
		const metadata: FProjectLogMetadata = { Origin: "CSharp" };
		const file = source.SourceFile;
		const line = source.SourceLine;

		if ( typeof file === "string" && file.length > 0
			&& file.length <= ProjectLogSourceChars
			&& !/[\u0000-\u001F\u007F]/u.test( file )
			&& typeof line === "number" && Number.isSafeInteger( line )
			&& line > 0 ) {
			metadata.SourceFile = file;
			metadata.SourceLine = line;
		}
		const stack = CSLogger.CleanStackInternal( source.Stack );

		if ( stack !== undefined ) {
			metadata.Stack = stack;
		}
		CSLogger.WriteInternal(
			level,
			message,
			source.Category ?? "Runtime",
			undefined,
			metadata,
		);
		if ( level === ELogType.Error ) {
			Trace.Error( message );
		}
	}

	public static LogDebug( message: string, category = "Runtime" ): void {
		CSLogger.WriteInternal( ELogType.Debug, message, category );
	}

	public static LogInfo( message: string, category = "Runtime" ): void {
		CSLogger.WriteInternal( ELogType.Info, message, category );
	}

	public static LogWarning( message: string, category = "Runtime" ): void {
		CSLogger.WriteInternal( ELogType.Warning, message, category );
	}

	public static LogError( message: string, category = "Runtime" ): void {
		CSLogger.WriteInternal( ELogType.Error, message, category );
		// the profiler's recording keeps every error (with its stack)
		Trace.Error( message );
	}

	/**
	 * `context` is prepended on its own line - use it for the "what failed"
	 * part that used to be console.error's first argument.
	 */
	public static LogException(
		error: unknown,
		context?: string,
		category = "Runtime",
	): void {
		const stack = error instanceof Error ? error.stack : undefined;
		const detail = error instanceof Error ? ( stack
			?? error.message ) : String( error );
		const text = context ? `${ context }\n${ detail }` : detail;

		CSLogger.WriteInternal(
			ELogType.Error,
			text,
			category,
			stack,
		);
		Trace.Error( text );
	}

	/**
	 * Unlike the C# GameLogger this is ported from, logs at Debug level, not
	 * Info - a property-set trace is debug noise, not something to ship.
	 */
	public static LogValue<TValue>(
		propertyName: string,
		value: TValue,
		category = "Runtime",
	): void {
		CSLogger.WriteInternal(
			ELogType.Debug,
			`Set ${ propertyName } to ${ String( value ) }`,
			category,
		);
	}

	/**
	 * Posts the lines buffered since the last flush to this page's project
	 * log. No-op in a production build, off localhost, or when nothing is new.
	 */
	public static FlushToDisk(): void {
		if ( !CSLogger._sealed ) {
			void CSLogger.PostInternal();
		}
	}

	/**
	 * Seal the realm's queue and await acknowledgment of every retained line.
	 */
	public static async DrainProjectLog(): Promise<boolean> {
		if ( !CSLogger.ToSidecar ) {
			return true;
		}
		CSLogger._sealed = true;
		const deadline = AbortSignal.timeout( 1500 );

		while ( CSLogger._pendingPost || CSLogger._pendingBatch
			|| CSLogger._buffer.length > 0 ) {
			if ( deadline.aborted ) {
				return false;
			}
			if ( await CSLogger.PostInternal( deadline ) ) {
				continue;
			}
			// Only authenticated exact batches can safely retry an ambiguous
			// failure. One retry per batch, within the original drain deadline.
			if ( deadline.aborted || !CSLogger._pendingBatch?.Retryable
				|| !( await CSLogger.PostInternal( deadline ) ) ) {
				return false;
			}
		}
		if ( CSLogger._dropped === 0 ) {
			return true;
		}
		CSLogger.ReportDroppedInternal();

		return false;
	}

	private static ReportDroppedInternal(): void {
		if ( CSLogger._dropReported ) {
			return;
		}
		CSLogger._dropReported = true;
		const count = CSLogger._dropped;
		const noun = count === 1 ? "line" : "lines";

		console.warn(
			`[Logger] dropped ${ count } project log ${ noun }`,
		);
	}

	private static PostInternal(
		signal = AbortSignal.timeout( 1000 ),
	): Promise<boolean> {
		if ( CSLogger._pendingPost ) {
			return CSLogger._pendingPost;
		}
		if ( !CSLogger.ToSidecar || ( !CSLogger._pendingBatch
			&& CSLogger._buffer.length === 0 ) ) {
			return Promise.resolve( true );
		}
		const session = CSLogger._projectLogSession;
		// Keep the exact serialized body until the receiver acknowledges it.
		const snapshot = CSLogger._pendingBatch
			? []
			: CSLogger.TakeBatchInternal();

		if ( session !== undefined && !CSLogger._pendingBatch ) {
			CSLogger._producerId ??= crypto.randomUUID();
			CSLogger._pendingBatch = {
				Body: CSLogger.ProjectLogBodyInternal( snapshot ),
				Header: `${ CSLogger._producerId }:${ CSLogger._nextSequence }`,
				Count: snapshot.length,
			};
		}
		const batch = CSLogger._pendingBatch;
		let retryable = true;

		CSLogger._pendingPost = fetch( CSLogger._projectLogUrl, {
			method: "POST",
			signal,
			headers: {
				"Content-Type": "application/json",
				...( session !== undefined && batch ? {
					"X-CSE-Log-Session": session,
					"X-CSE-Log-Batch": batch.Header,
				} : {} ),
			},
			body: batch?.Body ?? CSLogger.ProjectLogBodyInternal( snapshot ),
		} )
			.then( ( response ) => {
				if ( !response.ok ) {
					retryable = [500, 503, 429].includes( response.status );
					throw new Error( "project log " + response.status );
				}
				if ( batch && CSLogger._pendingBatch === batch ) {
					CSLogger._pendingBatch = undefined;
					CSLogger._nextSequence += 1;
				}
				return true;
			} )
			.catch( ( error: unknown ) => {
				if ( batch ) {
					batch.Retryable = retryable;
				} else {
					CSLogger._buffer.unshift( ...snapshot );
					CSLogger.TrimBufferInternal();
				}
				console.warn(
					"[Logger] failed to reach the project log",
					error,
				);
				return false;
			} )
			.finally( () => {
				CSLogger._pendingPost = undefined;
			} );
		return CSLogger._pendingPost;
	}

	/**
	 * Flushes on a timer, and on tab close on the main thread. Call once per
	 * realm that logs (each has its own buffer).
	 */
	public static SetupAutoFlush( intervalMs = 5000 ): void {
		if ( CSLogger.ToSidecar && typeof document === "undefined" ) {
			self.addEventListener?.(
				"message",
				CSLogger.ReceiveSessionInternal,
			);
		}
		setInterval( () => CSLogger.FlushToDisk(), intervalMs );
		// the main thread only
		WorkerScope()
			.addEventListener?.( "beforeunload", () => CSLogger.FlushToDisk() );
	}

	// #region Private API

	private static IsSessionTokenInternal( token: unknown ): token is string {
		return typeof token === "string" && /^[a-f0-9]{64}$/u.test( token );
	}

	private static ReceiveSessionInternal(
		event: MessageEvent<unknown>,
	): void {
		const message = event.data as {
			type?: unknown; token?: unknown; port?: unknown;
		} | null;

		if ( message?.type === "cse-project-log-session"
			&& CSLogger.IsSessionTokenInternal( message.token ) ) {
			CSLogger._projectLogSession ??= message.token;
			event.stopImmediatePropagation();
		}
		if ( message?.type === "cse-project-log-drain"
			&& message.port instanceof MessagePort ) {
			const port = message.port;

			event.stopImmediatePropagation();
			void CSLogger.DrainProjectLog().then( ok => {
				port.postMessage( ok );
				port.close();
			} );
		}
	}

	private static TakeBatchInternal(): FBufferedLogLine[] {
		const available = Math.min(
			CSLogger._maxBatch,
			CSLogger._buffer.length,
		);
		let accepted = 1;
		let low = 2;
		let high = available;

		while ( low <= high ) {
			const mid = ( low + high ) >> 1;
			const bytes = CSLogger.BodyBytesInternal(
				CSLogger._buffer.slice( 0, mid ),
			);

			if ( bytes <= CSLogger._maxBody ) {
				accepted = mid;
				low = mid + 1;
			}
			else {
				high = mid - 1;
			}
		}

		return CSLogger._buffer.splice( 0, accepted );
	}

	private static BodyBytesInternal(
		lines: readonly FBufferedLogLine[],
	): number {
		return new TextEncoder().encode(
			CSLogger.ProjectLogBodyInternal( lines ),
		).length;
	}

	private static TrimBufferInternal(): void {
		const extra = CSLogger._buffer.length + ( CSLogger._pendingBatch?.Count
			?? 0 ) - ProjectLogMaxRecords;

		if ( extra > 0 ) {
			CSLogger._dropped += extra;
			CSLogger._buffer.splice( 0, extra );
		}
	}

	private static ProjectLogBodyInternal(
		lines: readonly FBufferedLogLine[],
	): string {
		return JSON.stringify( {
			records: lines.map( ( line ) => CSLogger.ProjectRecordInternal(
				line,
			) ),
		} );
	}

	private static ProjectRecordInternal(
		{ Line: line, Category, ...metadata }: FBufferedLogLine,
	): FProjectLogMetadata & {
		Time: string;
		Severity: string;
		Category: string;
		Message: string;
	} {
		const match = /^\[([^\]]+)\] \[(Debug|Info|Warning|Error)\] ([\s\S]*)$/u
			.exec( line );
		const time = match?.[1] ?? new Date().toISOString();

		return {
			Time: time.length <= 40 ? time : time.slice( 0, 40 ),
			Severity: match?.[2] ?? "Info",
			Category,
			Message: CSLogger.CleanInternal( match?.[3] ?? line ),
			...metadata,
		};
	}

	private static CleanInternal( text: string ): string {
		const cleaned = text
			.replace( /[\u0000-\u001F\u007F]/gu, " " )
			.trim()
			.slice( 0, 1024 );

		return cleaned.length > 0 ? cleaned : "?";
	}

	private static MinimumInternal( category: string ): ELogType {
		const configured = CSLogger._minimumByCategory.get( category );

		if ( configured !== undefined ) {
			return configured;
		}
		return __DEV__ ? ELogType.Debug : ELogType.Info;
	}

	private static IsCategoryInternal( category: unknown ): category is string {
		return typeof category === "string"
			&& /^[A-Za-z][A-Za-z0-9]{0,63}$/u.test( category );
	}

	private static WriteInternal(
		logType: ELogType,
		message: string,
		category: string,
		stack?: string,
		managedMetadata?: FProjectLogMetadata,
	): void {
		const validCategory = CSLogger.IsCategoryInternal( category )
			? category
			: "Runtime";

		if ( logType < CSLogger.MinimumInternal( validCategory ) ) {
			return;
		}
		const caller = CSLogger.GetCallSiteInternal();
		const formatted = `[${ caller }] ${ message }`;
		const line =
			`[${ new Date().toISOString() }] `
				+ `[${ ELogType[logType] }] ${ formatted }`;

		CSLogger._hostSink?.( line.slice( 0, 2048 ) );
		if ( CSLogger.ToSidecar && !CSLogger._sealed ) {
			CSLogger._buffer.push(
				{
					Line: line.slice( 0, 2048 ),
					Category: validCategory,
					...( managedMetadata
						?? CSLogger.MetadataInternal( caller, stack ) ),
				},
			);
			CSLogger.TrimBufferInternal();
		}

		switch ( logType ) {
			case ELogType.Debug:
				console.debug( formatted );
				break;
			case ELogType.Info:
				console.log( formatted );
				break;
			case ELogType.Warning:
				console.warn( formatted );
				break;
			case ELogType.Error:
				console.error( formatted );
				break;
		}
	}

	private static MetadataInternal(
		caller: string,
		stack?: string,
	): FProjectLogMetadata {
		const metadata: FProjectLogMetadata = {};
		// V8 stack frames: "at file:line:column" or "at fn (file:line:column)".
		const frame = /^at (?:async )?(.*)$/u.exec( caller )?.[1];
		const open = frame?.indexOf( " (" ) ?? -1;
		const location = frame && open >= 0 && frame.endsWith( ")" )
			? frame.slice( open + 2, -1 ) : frame;
		const match = /^(.*):(\d+):\d+$/u.exec( location ?? "" );
		const file = match?.[1];
		const line = Number( match?.[2] );

		if ( file && file.length <= ProjectLogSourceChars
			&& !/[\u0000-\u001F\u007F]/u.test( file )
			&& Number.isSafeInteger( line ) && line > 0 ) {
			metadata.SourceFile = file;
			metadata.SourceLine = line;
		}
		const clean = CSLogger.CleanStackInternal( stack );

		if ( clean !== undefined ) {
			metadata.Stack = clean;
		}
		return metadata;
	}

	private static CleanStackInternal( stack: unknown ): string | undefined {
		if ( typeof stack !== "string"
			|| stack.length === 0 ) {
			return undefined;
		}
		const clean = stack.replace( /\r\n?/gu, "\n" )
			.replace( /[\u0000-\u0008\u000B-\u001F\u007F]/gu, " " )
			.slice( 0, ProjectLogStackChars );

		return clean.length > 0 ? clean : undefined;
	}

	private static GetCallSiteInternal(): string {
		// Frame 0 is the "Error" header line itself; 1 = GetCallSite, 2 =
		// Write, 3 = LogInfo/LogWarning/LogError/LogException/LogValue, 4 = the
		// actual caller.
		const frame = new Error().stack?.split( "\n" )[4]?.trim();

		return frame ?? "unknown";
	}

	// #endregion
}

/** Legacy constructor name. Same function as {@link CSLogger}. */
export { CSLogger as Logger };
