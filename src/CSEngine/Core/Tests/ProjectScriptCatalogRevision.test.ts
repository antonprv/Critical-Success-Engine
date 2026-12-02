// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	CSProjectScriptCatalogRevision,
} from "../BuildTools/ProjectScriptCatalogRevision";
import type {
	FScriptCatalogEntry,
} from "../Source/Engine/Projects/ProjectScriptCatalogStatus";

function Entry( Name: string ): FScriptCatalogEntry {
	return {
		Name,
		File: Name + ".ts",
		Export: Name,
		Module: "Game",
		Text: Name,
	};
}

function Deferred() {
	let resolve!: ( entries: FScriptCatalogEntry[] ) => void;
	let reject!: ( error: unknown ) => void;
	const promise = new Promise<FScriptCatalogEntry[]>( ( yes, no ) => {
		resolve = yes; reject = no;
	} );

	return { promise, resolve, reject };
}

function Fixture() {
	const build = vi.fn<
		( signal: AbortSignal ) => Promise<readonly FScriptCatalogEntry[]>
	>();
	const invalidate = vi.fn();
	const log = vi.fn();
	const catalog = new CSProjectScriptCatalogRevision(
		build,
		invalidate,
		log,
	);

	return { catalog, build, invalidate, log };
}

beforeEach( () => vi.useFakeTimers() );
afterEach( () => vi.useRealTimers() );

it(
	"coalesces saves, serializes builds, and makes concurrent readers wait for "
		+ "the latest revision",
	async () => {
		const { catalog, build, log } = Fixture();
		const stale = Deferred();
		const latest = Deferred();
		build.mockReturnValueOnce( stale.promise )
			.mockReturnValueOnce( latest.promise );
		catalog.Start();
		catalog.Changed();
		catalog.Changed();
		expect( catalog.Snapshot ).toEqual( {
			state:"building", revision:3, completed:0, successful:0, error:null,
			entries:[],
		} );
		await vi.advanceTimersByTimeAsync( 100 );
		expect( build ).toHaveBeenCalledTimes( 1 );

		const a = catalog.Current();
		const c = catalog.Current();
		catalog.Changed();
		await vi.advanceTimersByTimeAsync( 100 );
		expect( build ).toHaveBeenCalledTimes( 1 );
		stale.resolve( [Entry( "Stale" )] );
		await vi.advanceTimersByTimeAsync( 0 );
		expect( build ).toHaveBeenCalledTimes( 2 );
		expect( catalog.Snapshot )
			.toMatchObject(
				{ state:"building", revision:4, successful:0, entries:[] },
			);
		const expected = [Entry( "Latest" )];
		latest.resolve( expected );
		expect( await Promise.all( [a,c] ) ).toEqual( [expected,expected] );
		expect( catalog.Snapshot ).toEqual( {
			state:"ready", revision:4, completed:4, successful:4, error:null,
			entries:expected,
		} );
		expect( log ).not.toHaveBeenCalled();
		catalog.Close();
		expect( vi.getTimerCount() ).toBe( 0 );
	},
);

it(
	"does not publish an obsolete failure and keeps the next scheduled build",
	async () => {
		const { catalog, build, log } = Fixture();
		const stale = Deferred();
		build.mockReturnValueOnce( stale.promise )
			.mockResolvedValueOnce( [Entry( "Latest" )] );
		catalog.Start();
		await vi.advanceTimersByTimeAsync( 100 );
		catalog.Changed();
		stale.reject( new Error( "obsolete error" ) );
		await vi.advanceTimersByTimeAsync( 0 );
		expect( catalog.Snapshot )
			.toMatchObject(
				{ state:"building", revision:2, error:null, successful:0 },
			);
		expect( log ).not.toHaveBeenCalled();
		expect( build ).toHaveBeenCalledTimes( 1 );
		await vi.advanceTimersByTimeAsync( 100 );
		expect( catalog.Snapshot )
			.toMatchObject( { state:"ready", revision:2, successful:2 } );
		expect( build ).toHaveBeenCalledTimes( 2 );
		catalog.Start();
		await vi.advanceTimersByTimeAsync( 100 );
		expect( build ).toHaveBeenCalledTimes( 2 );
		catalog.Close();
	},
);

it(
	"keeps a last-good snapshot, bounds diagnostics and refuses to load "
		+ "invalid current source",
	async () => {
		const { catalog, build, log } = Fixture();
		const good = [Entry( "Good" )];
		build.mockResolvedValueOnce( good );
		expect( await catalog.Current() ).toEqual( good );
		const long = "x".repeat( 5000 );
		build.mockRejectedValueOnce( long );
		catalog.Changed();
		expect( catalog.Snapshot )
			.toMatchObject( { state:"building", successful:1, entries:good } );
		await expect( catalog.Current() ).rejects
			.toThrow( long.slice( 0,4096 ) );
		expect( catalog.Snapshot ).toEqual( {
			state:"failed", revision:2, completed:2, successful:1,
			error:long.slice( 0,4096 ), entries:good,
		} );
		expect( log ).toHaveBeenLastCalledWith( long );
		const error = new Error( "no stack" );
		delete error.stack;
		build.mockRejectedValueOnce( error );
		catalog.Changed();
		await expect( catalog.Current() ).rejects.toThrow( "no stack" );
		expect( log ).toHaveBeenLastCalledWith( "no stack" );
		build.mockResolvedValueOnce( [] );
		catalog.Changed();
		expect( await catalog.Current() ).toEqual( [] );
		expect( catalog.Snapshot )
			.toMatchObject(
				{state:"ready", revision:4, successful:4, entries:[]},
			);
		catalog.Close();
	},
);

it.each( [true, false] )(
	"does not publish a pending result after close (success=%s)",
	async success => {
		const { catalog, build, invalidate, log } = Fixture();
		const pending = Deferred();
		build.mockReturnValueOnce( pending.promise );
		const result = catalog.Current();
		const rejection = expect( result ).rejects
			.toThrow( "Script catalog server closed" );
		await vi.advanceTimersByTimeAsync( 0 );
		const previous = catalog.Snapshot;
		catalog.Changed();
		catalog.Close();
		const calls = invalidate.mock.calls.length;
		const closed = catalog.Snapshot;
		catalog.Changed();
		if ( success ) {
			pending.resolve( [Entry( "Late" )] );
		}
		else {
			pending.reject( new Error( "late" ) );
		}
		await rejection;
		expect( catalog.Snapshot ).toBe( closed );
		expect( closed.successful ).toBe( previous.successful );
		expect( invalidate ).toHaveBeenCalledTimes( calls );
		expect( log ).not.toHaveBeenCalled();
		expect( vi.getTimerCount() ).toBe( 0 );
	},
);

it(
	"aborts an in-flight build when the owning server closes",
	async () => {
		const { catalog, build } = Fixture();
		let signal: AbortSignal | undefined;
		build.mockImplementationOnce( value => new Promise(
			( _resolve, reject ) => {
				signal = value;
				value.addEventListener(
					"abort",
					() => reject( new Error( "aborted" ) ),
					{ once: true },
				);
			},
		) );
		const pending = catalog.Current();
		await vi.advanceTimersByTimeAsync( 0 );
		expect( signal ).toBeDefined();
		catalog.Close();
		expect( signal!.aborted ).toBe( true );
		await expect( pending ).rejects
			.toThrow( "Script catalog server closed" );
	},
);

it(
	"cancels a scheduled refresh and rejects requests after shutdown",
	async () => {
		const { catalog, build } = Fixture();
		catalog.Start();
		catalog.Close();
		await vi.advanceTimersByTimeAsync( 100 );
		expect( build ).not.toHaveBeenCalled();
		await expect( catalog.Current() ).rejects
			.toThrow( "Script catalog server closed" );
	},
);
