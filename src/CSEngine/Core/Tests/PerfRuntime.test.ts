// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { CanUpdateBaseline, ObserveRuntime } from "../Perf/RuntimeHealth.mjs";

const Console = ( type: string, text: string ) => ( {
	type: () => type, text: () => text,
} );

describe( "valid performance measurements", () => {
	it(
		"keeps warnings informational and removes only its own listeners",
		() => {
			const page = new EventEmitter();
			const other = vi.fn();

			page.on( "console", other );
			const health = ObserveRuntime( page );

			page.emit( "console", Console( "info", "started" ) );
			page.emit( "console", Console( "warning", "optional feature" ) );
			expect( health.Issues ).toEqual( [ "optional feature" ] );
			expect( () => health.Assert() ).not.toThrow();
			health.Dispose();
			page.emit( "console", Console( "error", "another scene" ) );
			expect( health.Issues ).toEqual( [ "optional feature" ] );
			expect( page.listenerCount( "console" ) ).toBe( 1 );
			expect( page.listenerCount( "pageerror" ) ).toBe( 0 );
			expect( other ).toHaveBeenCalledTimes( 3 );
			expect( CanUpdateBaseline( [ {} ] ) ).toBe( true );
			expect( CanUpdateBaseline( [] ) ).toBe( false );
		},
	);

	it(
		"rejects worker errors after a warning storm without a baseline update",
		() => {
			const page = new EventEmitter();
			const health = ObserveRuntime( page );

			for ( let i = 0; i < 25; i++ ) {
				page.emit( "console", Console( "warning", `warning ${ i }` ) );
			}
			page.emit(
				"console",
				Console( "error", "RuntimeError: function signature mismatch" ),
			);
			expect( health.Issues ).toHaveLength( 20 );
			let failure!: Error
			& { runtimeIssues: string[]; runtimeErrors: string[]; };

			try {
				health.Assert();
			} catch ( error ) {
				failure = error as typeof failure;
			}
			expect( failure.message )
				.toContain( "function signature mismatch" );
			expect( failure.runtimeErrors )
				.toEqual( [ "RuntimeError: function signature mismatch" ] );
			expect( failure.runtimeIssues ).toHaveLength( 20 );
			expect( CanUpdateBaseline( [ {}, { error: failure.message } ] ) )
				.toBe( false );
			health.Dispose();
		},
	);

	it(
		"bounds uncaught page errors and preserves their diagnostic text",
		() => {
			const page = new EventEmitter();
			const health = ObserveRuntime( page );

			for ( let i = 0; i < 25; i++ ) {
				page.emit( "pageerror", new Error( "x".repeat( 3000 ) ) );
			}
			expect( health.Issues ).toHaveLength( 20 );
			expect( health.Issues[0] ).toHaveLength( 2000 );
			expect( () => health.Assert() )
				.toThrow( "Runtime errors invalidate measurement" );
			health.Dispose();
		},
	);
} );
