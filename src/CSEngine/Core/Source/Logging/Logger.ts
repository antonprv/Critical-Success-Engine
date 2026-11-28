// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ELogType } from "./LogType";
import { Trace } from "../Engine/Diagnostics/Trace";
import { WorkerScope } from "../Workers/Common/WorkerScope";

export class CSLogger {
	private static readonly _sidecarUrl = "http://127.0.0.1:4790/log";

	private static readonly _buffer: string[] = [];

	// Hosts that may talk to the local log sidecar (`vite dev` starts it).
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

	public static LogDebug( message: string ): void {
		if ( !__DEV__ ) {
			return;
		}
		CSLogger.WriteInternal( ELogType.Debug, message );
	}

	public static LogInfo( message: string ): void {
		CSLogger.WriteInternal( ELogType.Info, message );
	}

	public static LogWarning( message: string ): void {
		if ( !__DEV__ ) {
			return;
		}
		CSLogger.WriteInternal( ELogType.Warning, message );
	}

	public static LogError( message: string ): void {
		CSLogger.WriteInternal( ELogType.Error, message );
		// the profiler's recording keeps every error (with its stack)
		Trace.Error( message );
	}

	/**
	 * `context` is prepended on its own line - use it for the "what failed"
	 * part that used to be console.error's first argument.
	 */
	public static LogException( error: unknown, context?: string ): void {
		const detail = error instanceof Error ? ( error.stack
			?? error.message ) : String( error );
		const text = context ? `${ context }\n${ detail }` : detail;

		CSLogger.WriteInternal( ELogType.Error, text );
		Trace.Error( text );
	}

	/**
	 * Unlike the C# GameLogger this is ported from, logs at Debug level, not
	 * Info - a property-set trace is debug noise, not something to ship.
	 */
	public static LogValue<TValue>(
		propertyName: string,
		value: TValue,
	): void {
		if ( !__DEV__ ) {
			return;
		}
		CSLogger.WriteInternal(
			ELogType.Debug,
			`Set ${ propertyName } to ${ String( value ) }`,
		);
	}

	/**
	 * Posts the lines buffered since the last flush to the local sidecar. No-op
	 * in a production build, off localhost, or when nothing is new.
	 */
	public static FlushToDisk(): void {
		if ( !CSLogger.ToSidecar || CSLogger._buffer.length === 0 ) {
			return;
		}

		const snapshot = CSLogger._buffer.splice( 0, CSLogger._buffer.length );
		void fetch( CSLogger._sidecarUrl, {
			method: "POST",
			headers: { "Content-Type": "text/plain" },
			body: snapshot.join( "\n" ),
		} ).catch( ( error ) => {
			// Put the lines back so a sidecar that starts late doesn't lose
			// them.
			CSLogger._buffer.unshift( ...snapshot );
			console.warn(
				"[Logger] failed to reach log sidecar - is it running? (see "
					+ "Tools/LogServer.mjs)",
				error,
			);
		} );
	}

	/**
	 * Flushes on a timer, and on tab close on the main thread. Call once per
	 * realm that logs (each has its own buffer).
	 */
	public static SetupAutoFlush( intervalMs = 5000 ): void {
		setInterval( () => CSLogger.FlushToDisk(), intervalMs );
		// the main thread only
		WorkerScope()
			.addEventListener?.( "beforeunload", () => CSLogger.FlushToDisk() );
	}

	// #region Private API

	private static WriteInternal( logType: ELogType, message: string ): void {
		const formatted = `[${ CSLogger.GetCallSiteInternal() }] ${ message }`;
		const line =
			`[${ new Date().toISOString() }] `
				+ `[${ ELogType[logType] }] ${ formatted }`;

		if ( CSLogger.ToSidecar ) {
			CSLogger._buffer.push( line );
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
