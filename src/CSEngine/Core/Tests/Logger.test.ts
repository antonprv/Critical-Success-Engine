// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Logger } from "../Source/Logging/Logger";
import { ELogType } from "../Source/Logging/LogType";
import { SilenceConsole } from "./helpers";

type FBufferedLine = { Line: string; Category: string; };
type Buffer = { _buffer: FBufferedLine[]; };
const buffer = (): FBufferedLine[] => ( Logger as unknown as Buffer )._buffer;
const buffered = ( Line: string ): FBufferedLine => ( {
	Line,
	Category: "Runtime",
} );
const location = ( self as unknown as {
	location: { hostname: string; };
} ).location;
const originalHostname = location.hostname;

beforeEach( () => {
	buffer().length = 0;
} );
afterEach( () => {
	Logger.InitializeProjectLogSession( "" );
	Logger.ClearMinimumLevels();
	location.hostname = originalHostname; vi.useRealTimers();
} );

describe( "Logger", () => {
	it( "preserves the legacy logger constructor", async () => {
		const api = await import( "../Source/Logging/Logger" );
		expect( api.Logger ).toBe( api.CSLogger );
		const publicApi = await import( "../Source/Engine/Diagnostics/Logger" );
		expect( publicApi.CSLogger ).toBe( api.CSLogger );
		expect( publicApi.Logger ).toBe( api.CSLogger );
		expect( publicApi.ELogType ).toBe( ELogType );
		expect( publicApi.LogType ).toBe( ELogType );
	} );

	it( "writes to the matching console method, tagged with the caller", () => {
		const log = SilenceConsole();
		Logger.LogDebug( "d" );
		Logger.LogInfo( "i" );
		Logger.LogWarning( "w" );
		Logger.LogError( "e" );
		Logger.LogValue( "Speed", 7 );

		expect(
			log.debug.mock.calls.map(
				( c ) => String( c[0] ).replace( /^\[.*?\] /, "" ),
			),
		).toEqual( ["d", "Set Speed to 7"] );
		expect( String( log.log.mock.calls[0]![0] ) ).toMatch( /^\[.*\] i$/ );
		expect( String( log.warn.mock.calls[0]![0] ) ).toMatch( /\] w$/ );
		expect( String( log.error.mock.calls[0]![0] ) ).toMatch( /\] e$/ );
	} );

	it(
		"a production build keeps info, warning and error, and drops debug "
			+ "and value",
		() => {
			const log = SilenceConsole();
			vi.stubGlobal( "__DEV__", false );
			Logger.LogDebug( "d" );
			Logger.LogWarning( "w" );
			Logger.LogValue( "x", 1 );
			Logger.LogInfo( "i" );
			Logger.LogError( "e" );

			expect( log.debug ).not.toHaveBeenCalled();
			expect( log.warn ).toHaveBeenCalledTimes( 1 );
			expect( log.log ).toHaveBeenCalledTimes( 1 );
			expect( log.error ).toHaveBeenCalledTimes( 1 );
		},
	);

	it(
		"raises the Runtime minimum without changing another category",
		() => {
			const log = SilenceConsole();
			vi.stubGlobal( "__DEV__", false );
			Logger.SetMinimumLevel( "Physics", ELogType.Error );
			Logger.LogWarning( "still" );
			expect( log.warn ).toHaveBeenCalledTimes( 1 );
			log.warn.mockClear();

			Logger.SetMinimumLevel( "Runtime", ELogType.Error );
			Logger.LogWarning( "hidden" );
			Logger.LogInfo( "hidden info" );
			Logger.LogError( "kept" );
			expect( log.warn ).not.toHaveBeenCalled();
			expect( log.log ).not.toHaveBeenCalled();
			expect( log.error ).toHaveBeenCalledTimes( 1 );

			Logger.SetMinimumLevel( "", ELogType.Debug );
			Logger.SetMinimumLevel( "Runtime", 9 as ELogType );
			Logger.LogWarning( "still hidden" );
			expect( log.warn ).not.toHaveBeenCalled();

			Logger.ClearMinimumLevels();
			Logger.LogWarning( "back" );
			expect( log.warn ).toHaveBeenCalledTimes( 1 );
		},
	);

	it(
		"LogException keeps the stack, with or without context, and copes with "
			+ "non-errors",
		() => {
			const log = SilenceConsole();
			Logger.LogException( new Error( "boom" ), "while testing:" );
			Logger.LogException( new Error( "bare" ) );
			Logger.LogException( "just a string" );
			const noStack = new Error( "no stack" );
			delete noStack.stack;
			Logger.LogException( noStack );

			const lines = log.error.mock.calls.map( ( c ) => String( c[0] ) );
			expect( lines[0] ).toContain( "while testing:\nError: boom" );
			expect( lines[1] ).toContain( "Error: bare" );
			expect( lines[2] ).toMatch( /just a string$/ );
			expect( lines[3] ).toMatch( /no stack$/ );
		},
	);

	it(
		"filters the selected category and keeps it in the queued record",
		async () => {
			const log = SilenceConsole();
			location.hostname = "localhost";
			Logger.SetMinimumLevel( "Gameplay", ELogType.Warning );
			Logger.SetMinimumLevel( "constructor", ELogType.Error );
			Logger.LogDebug( "hidden debug", "Gameplay" );
			Logger.LogInfo( "hidden info", "Gameplay" );
			Logger.LogValue( "Hidden", 1, "Gameplay" );
			Logger.LogWarning( "visible warning", "Gameplay" );
			Logger.LogError( "visible error", "Gameplay" );
			Logger.LogException(
				new Error( "failure" ),
				"loading",
				"Gameplay",
			);
			Logger.LogInfo( "default" );
			Logger.LogWarning( "hidden constructor", "constructor" );
			Logger.LogError( "constructor error", "constructor" );
			Logger.LogInfo( "invalid category", "bad category" );
			Logger.LogInfo( "inherited name", "toString" );
			Logger.ClearMinimumLevels();
			Logger.LogDebug( "restored", "Gameplay" );
			const fetchMock = vi.fn<typeof fetch>(
				async () => new Response( null, { status: 204 } ),
			);
			vi.stubGlobal( "fetch", fetchMock );
			expect( await Logger.DrainProjectLog() ).toBe( true );
			const posted = JSON.parse(
				String( fetchMock.mock.calls[0]?.[1]?.body ),
			) as {
				records: {
					Category: string;
					Severity: string;
					Message: string;
				}[];
			};
			expect( posted.records.map( r => [r.Category, r.Severity] ) )
				.toEqual( [
					["Gameplay", "Warning"], ["Gameplay", "Error"],
					["Gameplay", "Error"],
					["Runtime", "Info"], ["constructor", "Error"],
					["Runtime", "Info"],
					["toString", "Info"], ["Gameplay", "Debug"],
				] );
			expect( posted.records.map( r => r.Message ).join( " " ) ).not
				.toMatch( /hidden/i );
			expect( log.warn ).toHaveBeenCalledTimes( 1 );
			expect( log.error ).toHaveBeenCalledTimes( 3 );
		},
	);

	it(
		"bounds and normalizes structured stacks without inventing one",
		async () => {
			SilenceConsole();
			location.hostname = "localhost";
			const error = new Error( "failure" );
			const prefix = "Error: failure\r\n\tat update\u0000\r";
			error.stack = prefix + "x".repeat( 3000 );
			Logger.LogException( error, "update", "Gameplay" );
			Logger.LogException( "not an error" );
			const send = vi.fn<typeof fetch>(
				async () => new Response( null, { status: 204 } ),
			);
			vi.stubGlobal( "fetch", send );
			expect( await Logger.DrainProjectLog() ).toBe( true );
			const records = JSON.parse(
				String( send.mock.calls[0]?.[1]?.body ),
			)
				.records as { Message: string; Stack?: string; }[];
			expect( records ).toHaveLength( 2 );
			const expected = "Error: failure\n\tat update \n";
			expect( records[0]?.Stack ).toBe(
				expected + "x".repeat( 2048 - expected.length ),
			);
			expect( records[0]?.Message ).toContain( "Error: failure" );
			expect( records[1] ).not.toHaveProperty( "Stack" );
		},
	);

	it( "only buffers lines for the log sidecar on localhost", () => {
		SilenceConsole();
		Logger.LogInfo( "remote" );
		expect( buffer() ).toEqual( [] );

		for ( const host of ["127.0.0.1", "localhost", "[::1]", "::1"] ) {
			location.hostname = host;
			Logger.LogInfo( `on ${ host }` );
		}
		expect( buffer() ).toHaveLength( 4 );
		expect( buffer()[0]?.Line )
			.toMatch( /^\[\d{4}-.*Z\] \[Info\] \[.*\] on 127\.0\.0\.1$/ );
		expect( ELogType[ELogType.Warning] ).toBe( "Warning" );
	} );

	describe( "FlushToDisk", () => {
		it(
			"reports an unacknowledged drain and retains the failed batch",
			async () => {
				SilenceConsole();
				location.hostname = "localhost";
				vi.stubGlobal(
					"fetch",
					vi.fn()
						.mockResolvedValue(
							new Response( null, { status: 500 } ),
						),
				);
				Logger.LogInfo( "retained on failure" );
				expect( await Logger.DrainProjectLog() ).toBe( false );
				expect( buffer() ).toHaveLength( 1 );
			},
		);
		it(
			"acknowledges in-flight and queued records before drain completes",
			async () => {
				SilenceConsole();
				location.hostname = "localhost";
				let acknowledge!: ( response: Response ) => void;
				const held = new Promise<Response>(
					resolve => {
						acknowledge = resolve;
					},
				);
				const send = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				).mockReturnValueOnce( held );
				vi.stubGlobal( "fetch", send );
				Logger.LogInfo( "early" );
				Logger.FlushToDisk();
				Logger.LogInfo( "late" );
				const drain = Logger.DrainProjectLog();
				expect( send ).toHaveBeenCalledTimes( 1 );
				acknowledge( new Response( null, { status: 204 } ) );
				expect( await drain ).toBe( true );
				expect( send ).toHaveBeenCalledTimes( 2 );
				expect( buffer() ).toEqual( [] );
			},
		);
		it(
			"delivers a kept line to the physics host and drops a hidden one",
			() => {
				SilenceConsole();
				const lines: string[] = [];

				vi.stubGlobal( "__DEV__", false );
				Logger.DeliverToHost( ( line ) => lines.push( line ) );
				Logger.LogDebug( "hidden" );
				Logger.LogError( "native step" );
				expect( lines ).toHaveLength( 1 );
				expect( lines[0] ).toContain( "[Error]" );
				expect( lines[0] ).toContain( "native step" );
				Logger.InitializeProjectLogSession(
					"#cse-log-session=" + "a".repeat( 64 ),
				);
				Logger.LogError( "after" );
				expect( lines ).toHaveLength( 1 );
			},
		);
		it(
			"sends a Play credential only as a header on the log intake",
			() => {
				SilenceConsole();
				const send = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				const token = "a".repeat( 64 );

				vi.stubGlobal( "fetch", send );
				location.hostname = "localhost";
				Logger.InitializeProjectLogSession(
					`#cse-log-session=${ token }`,
				);
				Logger.LogInfo( "play record" );
				Logger.FlushToDisk();

				expect( send )
					.toHaveBeenCalledWith(
						"/__cse/logs",
						expect.objectContaining( {
							headers: {
								"Content-Type": "application/json",
								"X-CSE-Log-Session": token,
								"X-CSE-Log-Batch": expect.stringMatching(
									/^[a-f0-9-]{36}:1$/u,
								),
							},
							body: expect.not.stringContaining( token ),
						} ),
					);
			},
		);
		it(
			"posts everything buffered to the sidecar in one request, then "
				+ "forgets it",
			async () => {
				SilenceConsole();
				const fetchMock = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				vi.stubGlobal( "fetch", fetchMock );
				location.hostname = "localhost";
				Logger.LogInfo( "one" );
				Logger.LogInfo( "two" );

				Logger.FlushToDisk();
				expect( fetchMock ).toHaveBeenCalledTimes( 1 );
				const [url, init] = fetchMock.mock.calls[0] as unknown as [
					string,
					RequestInit,
				];
				expect( url ).toBe( "/__cse/logs" );
				expect( init )
					.toMatchObject(
						{
							method: "POST",
							headers: {
								"Content-Type": "application/json",
							},
						},
					);
				const posted = JSON.parse( String( init.body ) ) as {
					records: {
						Time: string;
						Severity: string;
						Category: string;
						Message: string;
					}[];
				};

				expect( posted.records ).toHaveLength( 2 );
				expect( posted.records[0]?.Category ).toBe( "Runtime" );
				expect( posted.records[0]?.Severity ).toBe( "Info" );
				expect( posted.records[0]?.Message ).toMatch( /one$/u );
				expect( posted.records[1]?.Message ).toMatch( /two$/u );
				expect( buffer() ).toEqual( [] );

				Logger.FlushToDisk(); // nothing left: no second request
				expect( fetchMock ).toHaveBeenCalledTimes( 1 );
			},
		);

		it(
			"posts ten short records in one flush",
			() => {
				SilenceConsole();
				const fetchMock = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				vi.stubGlobal( "fetch", fetchMock );
				location.hostname = "localhost";
				for ( let index = 0; index < 10; index += 1 ) {
					Logger.LogInfo( "n" + index );
				}

				Logger.FlushToDisk();
				const init = ( fetchMock.mock.calls[0] as unknown as [
					string,
					RequestInit,
				] )[1];
				const posted = JSON.parse( String( init.body ) ) as {
					records: { Message: string; }[];
				};

				expect( fetchMock ).toHaveBeenCalledTimes( 1 );
				expect( posted.records ).toHaveLength( 10 );
				expect( buffer() ).toEqual( [] );
			},
		);

		it(
			"posts at most 64 short records and leaves the rest",
			() => {
				SilenceConsole();
				const fetchMock = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				vi.stubGlobal( "fetch", fetchMock );
				location.hostname = "localhost";
				for ( let index = 0; index < 65; index += 1 ) {
					Logger.LogInfo( "n" + index );
				}

				Logger.FlushToDisk();
				const init = ( fetchMock.mock.calls[0] as unknown as [
					string,
					RequestInit,
				] )[1];
				const body = String( init.body );
				const posted = JSON.parse( body ) as {
					records: { Message: string; }[];
				};

				expect( posted.records ).toHaveLength( 64 );
				expect( new TextEncoder().encode( body ).length )
					.toBeLessThanOrEqual( 65536 );
				expect( buffer() ).toHaveLength( 1 );
			},
		);

		it(
			"stops before the JSON body passes 65536 bytes",
			() => {
				SilenceConsole();
				const fetchMock = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				vi.stubGlobal( "fetch", fetchMock );
				location.hostname = "localhost";
				const line = "[2026-01-01T00:00:00.000Z] [Info] "
					+ "\u4e00".repeat( 1024 );

				for ( let index = 0; index < 40; index += 1 ) {
					buffer().push( buffered( line ) );
				}
				Logger.FlushToDisk();
				const init = ( fetchMock.mock.calls[0] as unknown as [
					string,
					RequestInit,
				] )[1];
				const body = String( init.body );
				const posted = JSON.parse( body ) as {
					records: { Message: string; }[];
				};
				const bytes = new TextEncoder().encode( body ).length;
				const larger = JSON.stringify( {
					records: [ ...posted.records, posted.records[0] ],
				} );

				expect( bytes ).toBeLessThanOrEqual( 65536 );
				expect( posted.records.length ).toBeGreaterThan( 9 );
				expect( posted.records.length ).toBeLessThan( 64 );
				expect( buffer() ).toHaveLength(
					40 - posted.records.length,
				);
				expect( new TextEncoder().encode( larger ).length )
					.toBeGreaterThan( 65536 );
			},
		);

		it(
			"keeps a managed exception stack in the project log message",
			() => {
				SilenceConsole();
				const fetchMock = vi.fn<typeof fetch>(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				vi.stubGlobal( "fetch", fetchMock );
				location.hostname = "localhost";
				const stack = "at Faulty.Update() in "
					+ "C:/Games/Moon/Source/Player.cs:line 14";
				Logger.LogError(
					"[C#] Mover on \"Cart\": "
						+ `InvalidOperationException: broken\n   ${ stack }`,
				);
				Logger.FlushToDisk();
				const posted = JSON.parse( String(
					fetchMock.mock.calls[0]?.[1]?.body,
				) ) as {
					records: { Message: string; Severity: string; }[];
				};
				const message = posted.records[0]?.Message ?? "";
				expect( posted.records[0]?.Severity ).toBe( "Error" );
				expect( message ).toContain(
					"InvalidOperationException: broken",
				);
				expect( message ).toContain( "Faulty.Update()" );
				expect( message ).toContain( "Player.cs:line 14" );
			},
		);

		it(
			"a production build keeps nothing and posts nothing, even on "
				+ "localhost (no sidecar there)",
			() => {
				SilenceConsole();
				vi.stubGlobal( "__DEV__", false );
				const fetchMock = vi.fn();
				vi.stubGlobal( "fetch", fetchMock );
				location.hostname = "localhost";
				Logger.LogWarning( "visible" );
				Logger.LogError( "shipped" );
				expect( buffer() ).toEqual( [] );
				Logger.FlushToDisk();
				expect( fetchMock ).not.toHaveBeenCalled();
			},
		);

		it( "does nothing off localhost", () => {
			const fetchMock = vi.fn();
			vi.stubGlobal( "fetch", fetchMock );
			buffer().push( buffered( "stale" ) );
			Logger.FlushToDisk();
			expect( fetchMock ).not.toHaveBeenCalled();
		} );

		it(
			"puts the lines back when the sidecar cannot be reached",
			async () => {
				const log = SilenceConsole();
				vi.stubGlobal(
					"fetch",
					vi.fn( () => Promise.reject( new Error( "refused" ) ) ),
				);
				location.hostname = "localhost";
				Logger.LogInfo( "keep me" );
				const line = buffer()[0]!;

				Logger.FlushToDisk();
				await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

				expect( buffer() ).toEqual( [line] );
				expect( log.warn ).toHaveBeenCalled();
			},
		);

		it(
			"puts the lines back when the project log refuses them",
			async () => {
				const log = SilenceConsole();

				vi.stubGlobal(
					"fetch",
					vi.fn( () => Promise.resolve(
						new Response( null, { status: 400 } ),
					) ),
				);
				location.hostname = "localhost";
				Logger.LogException( new Error( "boom" ), "while testing" );
				const line = buffer()[0]!;

				Logger.FlushToDisk();
				await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
				expect( buffer() ).toEqual( [line] );
				expect( log.warn ).toHaveBeenCalled();
				expect( line.Line ).toContain( "\n" );
			},
		);

		it(
			"sends a refused line again on the next flush",
			async () => {
				const log = SilenceConsole();
				const send = vi.fn()
					.mockResolvedValueOnce(
						new Response( null, { status: 500 } ),
					)
					.mockResolvedValue(
						new Response( null, { status: 204 } ),
					);
				const posted = ( call: unknown ): string => {
					const init = ( call as unknown as [
						string,
						RequestInit,
					] )[1];

					return String( init.body );
				};

				vi.stubGlobal( "fetch", send );
				location.hostname = "localhost";
				Logger.LogInfo( "retry me" );
				const line = buffer()[0]!;

				Logger.FlushToDisk();
				await vi.waitFor( () => {
					expect( buffer() ).toEqual( [line] );
				} );
				expect( log.warn ).toHaveBeenCalledWith(
					"[Logger] failed to reach the project log",
					expect.objectContaining( { message: "project log 500" } ),
				);
				Logger.FlushToDisk();
				await vi.waitFor( () => {
					expect( send ).toHaveBeenCalledTimes( 2 );
				} );
				await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );
				expect( buffer() ).toEqual( [] );
				expect( posted( send.mock.calls[1] ) )
					.toBe( posted( send.mock.calls[0] ) );
				expect( posted( send.mock.calls[1] ) )
					.toMatch( /retry me/u );
			},
		);

		it(
			"retries the identical authenticated batch before newer lines",
			async () => {
				SilenceConsole();
				location.hostname = "localhost";
				Logger.InitializeProjectLogSession(
					`#cse-log-session=${ "a".repeat( 64 ) }`,
				);
				const send = vi.fn<typeof fetch>()
					.mockRejectedValueOnce(
						new TypeError( "lost acknowledgement" ),
					)
					.mockResolvedValue( new Response( null, { status: 204 } ) );
				vi.stubGlobal( "fetch", send );
				Logger.LogInfo( "first" );
				Logger.FlushToDisk();
				await vi.waitFor(
					() => expect( console.warn ).toHaveBeenCalled(),
				);
				Logger.LogInfo( "second" );
				expect( await Logger.DrainProjectLog() ).toBe( true );
				const requests = send.mock.calls.map( ( [, init] ) => ( {
					batch: new Headers( init?.headers ).get(
						"X-CSE-Log-Batch",
					),
					body: init?.body,
				} ) );
				expect( requests ).toHaveLength( 3 );
				expect( requests[0]?.batch ).toMatch( /^[a-f0-9-]{36}:1$/u );
				expect( requests[1] ).toEqual( requests[0] );
				expect( requests[2]?.batch )
					.toBe( requests[0]?.batch?.replace( /:1$/u, ":2" ) );
				expect( requests[2]?.body ).toMatch( /second/u );
				expect( requests[2]?.body ).not.toMatch( /first/u );
			},
		);

		it.each( [false, true] )(
			"retries a lost acknowledgement while draining (in flight: %s)",
			async inFlight => {
				SilenceConsole();
				location.hostname = "localhost";
				Logger.InitializeProjectLogSession(
					`#cse-log-session=${ "a".repeat( 64 ) }`,
				);
				let reject!: ( error: Error ) => void;
				const held = new Promise<Response>( ( _, fail ) => {
					reject = fail;
				} );
				const send = vi.fn<typeof fetch>().mockReturnValueOnce( held )
					.mockResolvedValue( new Response( null, { status: 204 } ) );
				vi.stubGlobal( "fetch", send );
				Logger.LogInfo( "first" );
				if ( inFlight ) {
					Logger.FlushToDisk();
					Logger.LogInfo( "second" );
				}
				const drain = Logger.DrainProjectLog();
				reject( new TypeError( "lost acknowledgement" ) );
				expect( await drain ).toBe( true );
				expect( send ).toHaveBeenCalledTimes( inFlight ? 3 : 2 );
				expect( send.mock.calls[1]?.[1]?.headers )
					.toEqual( send.mock.calls[0]?.[1]?.headers );
				expect( send.mock.calls[1]?.[1]?.body )
					.toBe( send.mock.calls[0]?.[1]?.body );
				expect( buffer() ).toEqual( [] );
			},
		);

		it.each( [400, 403, 409, 429, 500, 503] )(
			"bounds drain retries on HTTP %s", async status => {
				SilenceConsole();
				location.hostname = "localhost";
				Logger.InitializeProjectLogSession(
					`#cse-log-session=${ "a".repeat( 64 ) }`,
				);
				const send = vi.fn<typeof fetch>(
					async () => new Response( null, { status } ),
				);
				vi.stubGlobal( "fetch", send );
				Logger.LogInfo( "unacknowledged" );
				expect( await Logger.DrainProjectLog() ).toBe( false );
				expect( send ).toHaveBeenCalledTimes( status >= 429 ? 2 : 1 );
				if ( status >= 429 ) {
					expect( send.mock.calls[1]?.[1] )
						.toEqual( send.mock.calls[0]?.[1] );
				}
			},
		);

		it( "does not retry after the drain deadline expires", async () => {
			SilenceConsole();
			location.hostname = "localhost";
			Logger.InitializeProjectLogSession(
				`#cse-log-session=${ "a".repeat( 64 ) }`,
			);
			const deadline = new AbortController();
			vi.spyOn( AbortSignal, "timeout" )
				.mockReturnValue( deadline.signal );
			const send = vi.fn<typeof fetch>( async () => {
				deadline.abort();
				throw new TypeError( "lost acknowledgement" );
			} );
			vi.stubGlobal( "fetch", send );
			Logger.LogInfo( "deadline" );
			expect( await Logger.DrainProjectLog() ).toBe( false );
			expect( send ).toHaveBeenCalledTimes( 1 );
		} );

		it(
			"does not start a later batch after the drain deadline",
			async () => {
				SilenceConsole();
				location.hostname = "localhost";
				Logger.InitializeProjectLogSession(
					`#cse-log-session=${ "a".repeat( 64 ) }`,
				);
				const deadline = new AbortController();
				vi.spyOn( AbortSignal, "timeout" )
					.mockReturnValue( deadline.signal );
				const send = vi.fn<typeof fetch>( async () => {
					deadline.abort();
					return new Response( null, { status: 204 } );
				} );
				vi.stubGlobal( "fetch", send );
				for ( let index = 0; index < 65; index += 1 ) {
					Logger.LogInfo( `queued ${ index }` );
				}
				expect( await Logger.DrainProjectLog() ).toBe( false );
				expect( send ).toHaveBeenCalledTimes( 1 );
				expect( buffer() ).toHaveLength( 1 );
				expect( buffer()[0]?.Line ).toMatch( /queued 64$/u );
			},
		);

		it(
			"bounds the authenticated queue and never advances a refused batch",
			async () => {
				SilenceConsole();
				location.hostname = "localhost";
				Logger.InitializeProjectLogSession(
					`#cse-log-session=${ "a".repeat( 64 ) }`,
				);
				const send = vi.fn<typeof fetch>(
					async () => new Response( null, { status: 503 } ),
				);
				vi.stubGlobal( "fetch", send );
				Logger.LogInfo( "retained" );
				Logger.FlushToDisk();
				await vi.waitFor(
					() => expect( console.warn ).toHaveBeenCalled(),
				);
				for ( let index = 0; index < 256; index += 1 ) {
					Logger.LogInfo( `queued ${ index }` );
				}
				expect( buffer() ).toHaveLength( 255 );
				expect( await Logger.DrainProjectLog() ).toBe( false );
				expect( send ).toHaveBeenCalledTimes( 3 );
				const first = send.mock.calls[0]?.[1];
				const retry = send.mock.calls[1]?.[1];
				expect( send.mock.calls[2]?.[1]?.headers )
					.toEqual( first?.headers );
				expect( send.mock.calls[2]?.[1]?.body ).toBe( first?.body );
				expect( retry?.headers ).toEqual( first?.headers );
				expect( retry?.body ).toBe( first?.body );
				expect( retry?.body ).toMatch( /retained/u );
				expect( retry?.body ).not.toMatch( /queued/u );
				Logger.InitializeProjectLogSession(
					`#cse-log-session=${ "b".repeat( 64 ) }`,
				);
				send.mockResolvedValue( new Response( null, { status: 204 } ) );
				Logger.LogInfo( "new session" );
				expect( await Logger.DrainProjectLog() ).toBe( true );
				expect( send ).toHaveBeenCalledTimes( 4 );
				const fresh = send.mock.calls[3]?.[1];
				const header = new Headers( fresh?.headers ).get(
					"X-CSE-Log-Batch",
				);
				expect( header ).toMatch( /^[a-f0-9-]{36}:1$/u );
				expect( header ).not
					.toBe(
						new Headers( first?.headers ).get( "X-CSE-Log-Batch" ),
					);
				expect( fresh?.body ).toMatch( /new session/u );
				expect( fresh?.body ).not.toMatch( /retained|queued/u );
			},
		);

		it(
			"names how many lines left the queue when drain finishes",
			async () => {
				const log = SilenceConsole();
				const send = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);

				vi.stubGlobal( "fetch", send );
				location.hostname = "localhost";
				for ( let index = 0; index < 256; index += 1 ) {
					Logger.LogInfo( `kept ${ index } end` );
				}
				expect( buffer() ).toHaveLength( 256 );
				expect( await Logger.DrainProjectLog() ).toBe( true );
				expect( log.warn ).not.toHaveBeenCalled();
				Logger.InitializeProjectLogSession( "" );
				for ( let index = 0; index < 258; index += 1 ) {
					Logger.LogInfo( `item ${ index } end` );
				}
				expect( buffer() ).toHaveLength( 256 );
				expect( buffer()[0]?.Line ).toMatch( /item 2 end$/u );
				expect( await Logger.DrainProjectLog() ).toBe( false );
				expect( log.warn ).toHaveBeenCalledTimes( 1 );
				expect( log.warn ).toHaveBeenCalledWith(
					"[Logger] dropped 2 project log lines",
				);
				expect( await Logger.DrainProjectLog() ).toBe( false );
				expect( log.warn ).toHaveBeenCalledTimes( 1 );
				Logger.InitializeProjectLogSession( "" );
				Logger.LogInfo( "fresh" );
				Logger.LogInfo( "extra" );
				for ( let index = 0; index < 255; index += 1 ) {
					Logger.LogInfo( `pad ${ index }` );
				}
				expect( await Logger.DrainProjectLog() ).toBe( false );
				expect( log.warn ).toHaveBeenLastCalledWith(
					"[Logger] dropped 1 project log line",
				);
			},
		);

		it(
			"finishes drain without posting when the page is not local",
			async () => {
				const send = vi.fn();

				vi.stubGlobal( "fetch", send );
				location.hostname = "example.com";
				buffer().push( buffered( "stale" ) );
				expect( await Logger.DrainProjectLog() ).toBe( true );
				expect( buffer() ).toEqual( [buffered( "stale" )] );
				expect( send ).not.toHaveBeenCalled();
			},
		);

		it(
			"stops drain when the in-flight post fails",
			async () => {
				const log = SilenceConsole();
				let fail!: ( error: Error ) => void;
				const held = new Promise<Response>(
					( _resolve, reject ) => {
						fail = reject;
					},
				);
				const send = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				).mockReturnValueOnce( held );

				vi.stubGlobal( "fetch", send );
				location.hostname = "localhost";
				Logger.LogInfo( "early" );
				Logger.FlushToDisk();
				Logger.LogInfo( "late" );
				const drain = Logger.DrainProjectLog();

				fail( new Error( "refused" ) );
				expect( await drain ).toBe( false );
				expect( buffer().length ).toBeGreaterThan( 0 );
				expect( log.warn ).toHaveBeenCalled();
			},
		);

		it(
			"does not post again after drain seals the realm",
			async () => {
				SilenceConsole();
				const send = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);

				vi.stubGlobal( "fetch", send );
				location.hostname = "localhost";
				Logger.LogInfo( "before" );
				expect( await Logger.DrainProjectLog() ).toBe( true );
				const calls = send.mock.calls.length;

				Logger.FlushToDisk();
				expect( send ).toHaveBeenCalledTimes( calls );
			},
		);

		it(
			"normalizes a line the project log parser does not recognize",
			() => {
				SilenceConsole();
				const send = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);

				vi.stubGlobal( "fetch", send );
				location.hostname = "localhost";
				buffer().push( buffered( "not a record" ) );
				buffer()
					.push(
						buffered( "[" + "T".repeat( 50 ) + "] [Info] kept" ),
					);
				buffer().push(
					buffered( "[2026-01-01T00:00:00.000Z] [Info] \n " ),
				);
				Logger.FlushToDisk();
				const init = ( send.mock.calls[0] as unknown as [
					string,
					RequestInit,
				] )[1];
				const posted = JSON.parse( String( init.body ) ) as {
					records: {
						Time: string;
						Severity: string;
						Message: string;
					}[];
				};

				expect( posted.records[0]?.Severity ).toBe( "Info" );
				expect( posted.records[0]?.Message ).toBe( "not a record" );
				expect( posted.records[0]?.Time ).toMatch( /^\d{4}-/u );
				expect( posted.records[1]?.Time ).toHaveLength( 40 );
				expect( posted.records[1]?.Message ).toBe( "kept" );
				expect( posted.records[2]?.Message ).toBe( "?" );
			},
		);

		it(
			"records an unknown call site when the stack is missing",
			() => {
				SilenceConsole();
				location.hostname = "localhost";
				const RealError = globalThis.Error;

				function MockError( message?: string ): Error {
					const error = new RealError( message );

					delete error.stack;
					return error;
				}
				vi.spyOn( globalThis, "Error" ).mockImplementation(
					MockError as unknown as ErrorConstructor,
				);
				Logger.LogInfo( "missing frame" );
				expect( buffer()[0]?.Line ).toContain( "[unknown]" );
			},
		);
	} );

	describe( "SetupAutoFlush", () => {
		it(
			"transfers a Play credential to a browser worker before flushing",
			() => {
				vi.useFakeTimers();
				SilenceConsole();
				const token = "b".repeat( 64 );
				location.hostname = "localhost";
				Logger.InitializeProjectLogSession(
					`#cse-log-session=${ token }`,
				);
				const postMessage = vi.fn();
				Logger.ConnectProjectLogWorker( { postMessage } );
				const message = postMessage.mock.calls[0]![0];
				Logger.InitializeProjectLogSession( "" );
				const send = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				vi.stubGlobal( "fetch", send );
				const addEventListener = vi.fn();
				Object.assign( self, { addEventListener } );
				try {
					Logger.SetupAutoFlush();
					const listener = addEventListener.mock.calls.find(
						( [type] ) => type === "message",
					)?.[1];
					const stopImmediatePropagation = vi.fn();
					listener( { data: message, stopImmediatePropagation } );
					expect( stopImmediatePropagation ).toHaveBeenCalledOnce();
					Logger.LogInfo( "worker record" );
					vi.advanceTimersByTime( 5000 );
					expect( send )
						.toHaveBeenCalledWith(
							"/__cse/logs",
							expect.objectContaining( {
								headers: expect.objectContaining(
									{ "X-CSE-Log-Session": token },
								),
							} ),
						);
				}
				finally {
					delete ( self as {
						addEventListener?: unknown;
					} ).addEventListener;
				}
			},
		);
		it(
			"posts the same project record from a worker, including a "
				+ "managed exception stack",
			() => {
				vi.useFakeTimers();
				SilenceConsole();
				const token = "c".repeat( 64 );
				location.hostname = "localhost";
				Logger.InitializeProjectLogSession(
					`#cse-log-session=${ token }`,
				);
				const postMessage = vi.fn();
				Logger.ConnectProjectLogWorker( { postMessage } );
				const message = postMessage.mock.calls[0]![0];
				Logger.InitializeProjectLogSession( "" );
				const send = vi.fn<typeof fetch>(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				vi.stubGlobal( "fetch", send );
				const addEventListener = vi.fn();
				Object.assign( self, { addEventListener } );
				try {
					Logger.SetupAutoFlush();
					const listener = addEventListener.mock.calls.find(
						( [type] ) => type === "message",
					)?.[1] as ( event: {
						data: unknown;
						stopImmediatePropagation(): void;
					} ) => void;
					listener( {
						data: message,
						stopImmediatePropagation: () => undefined,
					} );
					const stack = "at Faulty.Update() in "
						+ "C:/Games/Moon/Source/Player.cs:line 14";
					Logger.LogError(
						"[C#] Mover on \"Cart\": "
							+ "InvalidOperationException: broken\n   "
							+ stack,
					);
					vi.advanceTimersByTime( 5000 );
					const init = send.mock.calls[0]?.[1];

					if ( !init ) {
						throw new Error( "Missing worker log request" );
					}
					const posted = JSON.parse( String( init.body ) ) as {
						records: {
							Time: string;
							Severity: string;
							Category: string;
							Message: string;
						}[];
					};
					const record = posted.records[0];
					expect( Object.keys( record ?? {} ).sort() ).toEqual( [
						"Category",
						"Message",
						"Severity",
						"SourceFile",
						"SourceLine",
						"Time",
					] );
					expect( record ).toMatchObject( {
						SourceFile: expect.stringMatching(
							/Logger\.test\.ts$/u,
						),
						SourceLine: expect.any( Number ),
					} );
					expect( record?.Severity ).toBe( "Error" );
					expect( record?.Category ).toBe( "Runtime" );
					expect( record?.Message ).toContain(
						"InvalidOperationException: broken",
					);
					expect( record?.Message ).toContain( "Faulty.Update()" );
					expect( record?.Message ).toContain(
						"Player.cs:line 14",
					);
					expect( init.headers ).toMatchObject( {
						"X-CSE-Log-Session": token,
					} );
					expect( String( init.body ) ).not.toContain( token );
				}
				finally {
					delete ( self as {
						addEventListener?: unknown;
					} ).addEventListener;
				}
			},
		);
		it(
			"flushes on a timer and when the page closes (main thread only)",
			async () => {
				vi.useFakeTimers();
				SilenceConsole();
				const fetchMock = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				vi.stubGlobal( "fetch", fetchMock );
				location.hostname = "localhost";

				const listeners: Record<string, () => void> = {};
				( self as unknown as {
					addEventListener: (
						type: string,
						callback: () => void,
					) => void;
				} ).addEventListener = ( type, callback ) => {
					listeners[type] = callback;
				};

				Logger.SetupAutoFlush( 1000 );
				Logger.LogInfo( "a" );
				await vi.advanceTimersByTimeAsync( 1000 );
				expect( fetchMock ).toHaveBeenCalledTimes( 1 );

				Logger.LogInfo( "b" );
				listeners["beforeunload"]!();
				expect( fetchMock ).toHaveBeenCalledTimes( 2 );

				delete ( self as unknown as {
					addEventListener?: unknown;
				} ).addEventListener;
			},
		);

		it(
			"works in a worker realm that has no addEventListener, and uses a "
				+ "5 s default interval",
			() => {
				vi.useFakeTimers();
				const fetchMock = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);
				vi.stubGlobal( "fetch", fetchMock );
				SilenceConsole();
				location.hostname = "localhost";

				expect( () => Logger.SetupAutoFlush() ).not.toThrow();
				Logger.LogInfo( "x" );
				vi.advanceTimersByTime( 4999 );
				expect( fetchMock ).not.toHaveBeenCalled();
				vi.advanceTimersByTime( 1 );
				expect( fetchMock ).toHaveBeenCalledTimes( 1 );
			},
		);

		it(
			"answers a worker drain on its port and ignores a bare object",
			async () => {
				vi.useFakeTimers();
				SilenceConsole();
				const send = vi.fn(
					() => Promise.resolve(
						new Response( null, { status: 204 } ),
					),
				);

				vi.stubGlobal( "fetch", send );
				location.hostname = "localhost";
				const addEventListener = vi.fn();

				Object.assign( self, { addEventListener } );
				try {
					Logger.SetupAutoFlush();
					const listener = addEventListener.mock.calls.find(
						( [type] ) => type === "message",
					)?.[1] as ( event: {
						data: unknown;
						stopImmediatePropagation(): void;
					} ) => void;
					const ignored = vi.fn();

					listener( {
						data: {
							type: "cse-project-log-drain",
							port: {},
						},
						stopImmediatePropagation: ignored,
					} );
					expect( ignored ).not.toHaveBeenCalled();
					expect( send ).not.toHaveBeenCalled();
					Logger.LogInfo( "worker line" );
					const channel = new MessageChannel();
					const received = new Promise<unknown>( resolve => {
						channel.port1.onmessage = event => {
							resolve( event.data );
						};
					} );
					const stop = vi.fn();

					listener( {
						data: {
							type: "cse-project-log-drain",
							port: channel.port2,
						},
						stopImmediatePropagation: stop,
					} );
					expect( stop ).toHaveBeenCalledOnce();
					await vi.waitFor( async () => {
						expect( await received ).toBe( true );
					} );
					expect( buffer() ).toEqual( [] );
					expect( send ).toHaveBeenCalledTimes( 1 );
					channel.port1.close();
				}
				finally {
					delete ( self as {
						addEventListener?: unknown;
					} ).addEventListener;
				}
			},
		);

		it(
			"answers false when the worker drain cannot post",
			async () => {
				vi.useFakeTimers();
				SilenceConsole();
				vi.stubGlobal(
					"fetch",
					vi.fn( () => Promise.resolve(
						new Response( null, { status: 500 } ),
					) ),
				);
				location.hostname = "localhost";
				const addEventListener = vi.fn();

				Object.assign( self, { addEventListener } );
				try {
					Logger.SetupAutoFlush();
					const listener = addEventListener.mock.calls.find(
						( [type] ) => type === "message",
					)?.[1] as ( event: {
						data: unknown;
						stopImmediatePropagation(): void;
					} ) => void;

					Logger.LogInfo( "kept" );
					const channel = new MessageChannel();
					const received = new Promise<unknown>( resolve => {
						channel.port1.onmessage = event => {
							resolve( event.data );
						};
					} );

					listener( {
						data: {
							type: "cse-project-log-drain",
							port: channel.port2,
						},
						stopImmediatePropagation: () => undefined,
					} );
					await vi.waitFor( async () => {
						expect( await received ).toBe( false );
					} );
					expect( buffer() ).toHaveLength( 1 );
					channel.port1.close();
				}
				finally {
					delete ( self as {
						addEventListener?: unknown;
					} ).addEventListener;
				}
			},
		);

		it( "does not send a credential before one exists", () => {
			const postMessage = vi.fn();

			Logger.InitializeProjectLogSession( "" );
			Logger.ConnectProjectLogWorker( { postMessage } );
			expect( postMessage ).not.toHaveBeenCalled();
		} );

		it( "does not listen for worker messages on the main page", () => {
			vi.useFakeTimers();
			SilenceConsole();
			vi.stubGlobal( "document", { } );
			location.hostname = "localhost";
			const addEventListener = vi.fn();

			Object.assign( self, { addEventListener } );
			try {
				Logger.SetupAutoFlush();
				expect(
					addEventListener.mock.calls.map(
						( [type] ) => type,
					),
				).not.toContain( "message" );
			}
			finally {
				delete ( self as {
					addEventListener?: unknown;
				} ).addEventListener;
			}
		} );
	} );
} );
