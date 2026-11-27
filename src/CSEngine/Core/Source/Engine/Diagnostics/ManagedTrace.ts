// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Trace, type CSTraceRecorder } from "./Trace";

/** .NET's Dev browser profiler emits sampled managed calls as measures. */
export class CSManagedTrace {
	private readonly _observer: PerformanceObserver | null;

	public constructor(
		private readonly _trace: CSTraceRecorder = Trace,
		private readonly _performance: Pick<
			Performance,
			"clearMeasures"
		> = performance,
		Observer: typeof PerformanceObserver | null = (
			typeof PerformanceObserver === "undefined"
				? null
				: PerformanceObserver
		),
	) {
		this._observer = Observer ? new Observer( ( list ) => {
			this.TakeInternal( list.getEntries() );
		} ) : null;
		this._observer?.observe( { entryTypes: [ "measure" ] } );
	}

	/** Include the final queued managed calls before stopping a recording. */
	public Flush(): void {
		this.TakeInternal( this._observer?.takeRecords() ?? [] );
	}

	public Dispose(): void {
		this._observer?.disconnect();
	}

	private TakeInternal( entries: PerformanceEntryList ): void {
		for ( const entry of entries ) {
			// Managed names are Type:Method (arguments), not JS runtime marks.
			if ( !/^[^:]+:[^()]+\(/u.test( entry.name )
				|| entry.name.startsWith( "mono." )
				|| entry.name.includes( "://" ) ) {
				continue;
			}
			if ( this._trace.Recording ) {
				this._trace.Span(
					`C# ${ entry.name }`, entry.startTime,
					entry.startTime + entry.duration,
				);
			}
			// The browser otherwise retains every sampled call indefinitely.
			this._performance.clearMeasures( entry.name );
		}
	}
}

/** @deprecated Use CSManagedTrace. */
export { CSManagedTrace as ManagedTrace };
