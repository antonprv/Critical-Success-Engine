// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it, vi } from "vitest";
import { CSManagedTrace } from "../Source/Engine/Diagnostics/ManagedTrace";
import { ETraceKind, CSTraceRecorder } from "../Source/Engine/Diagnostics/Trace";

describe( "managed calls in the profiler", () => {
	it( "records method measures and drains the final queued call", () => {
		let callback!: PerformanceObserverCallback;
		let pending: PerformanceEntryList = [];
		const observe = vi.fn(),
			disconnect = vi.fn();
		class Observer {
			public constructor( given: PerformanceObserverCallback ) {
				callback = given;
			}

			public observe = observe;

			public disconnect = disconnect;

			public takeRecords = () => pending;
		}
		const clearMeasures = vi.fn();
		const recorder = new CSTraceRecorder( "Physics", () => 20, 1000 );
		const managed = new CSManagedTrace( recorder, { clearMeasures },
			Observer as unknown as typeof PerformanceObserver );
		const entry = ( name: string ): PerformanceEntry => ( {
			name, entryType: "measure", startTime: 10, duration: 2,
			toJSON: () => ( {} ),
		} );
		const emit = ( entries: PerformanceEntryList ): void => callback(
			{ getEntries: () => entries } as PerformanceObserverEntryList,
			{} as PerformanceObserver,
		);

		emit( [ entry( "Physics:Step ()" ) ] );
		recorder.Start();
		emit( [ entry( "Physics:Step ()" ), entry( "mono.startRuntime" ),
			entry( "mono.callCsFunction:Physics:Step ()" ),
			entry( "http://host:run()" ) ] );
		pending = [ entry( "Game:Update (single)" ) ];
		managed.Flush();
		const result = recorder.Stop();

		expect( result.Names )
			.toEqual( [ "C# Physics:Step ()", "C# Game:Update (single)" ] );
		expect( Array.from( result.Events ) ).toEqual( [
			ETraceKind.Span, 0, 1010, 2, ETraceKind.Span, 1, 1010, 2,
		] );
		expect( clearMeasures ).toHaveBeenCalledTimes( 3 );
		expect( clearMeasures ).not.toHaveBeenCalledWith( "mono.startRuntime" );
		expect( observe ).toHaveBeenCalledWith( { entryTypes: [ "measure" ] } );
		managed.Dispose();
		expect( disconnect ).toHaveBeenCalledOnce();
		vi.stubGlobal( "PerformanceObserver", Observer );
		new CSManagedTrace().Dispose();
	} );

	it( "works on hosts without PerformanceObserver", () => {
		vi.stubGlobal( "PerformanceObserver", undefined );
		const managed = new CSManagedTrace();

		managed.Flush();
		managed.Dispose();
	} );
} );
