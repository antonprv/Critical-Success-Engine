// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { expect, it } from "vitest";

import {
	FormatProjectServerLog,
	ProjectLogPlugin,
	ProjectLogRoute,
	ProjectServerLogGenerationPath,
	ProjectServerLogPath,
	ReadProjectGameLogWarnings,
	ReadProjectServerLogWarnings,
	WriteProjectServerLog,
} from "../BuildTools/ProjectLogPlugin";

const Moon = "C:/Games/Moon/Moon.cseproject";
const Sun = "D:\\Games\\Sun\\Sun.cseproject";

interface FReply {
	statusCode: number;
	headers: [string, string][];
	body: string;
	setHeader: ( name: string, value: string ) => void;
	end: ( body?: string ) => void;
}

function Reply(): FReply {
	const headers: [string, string][] = [];
	const response = {
		statusCode: 0,
		headers,
		body: "",
		setHeader: ( name: string, value: string ): void => {
			headers.push( [name, value] );
		},
		end: ( body?: string ): void => {
			response.body = body ?? "";
		},
	};

	return response;
}

function Mount( projectFile: string, projectDirectory?: string ): {
	plugin: ReturnType<typeof ProjectLogPlugin>;
	handler: (
		request: {
			method?: string;
			url?: string;
			headers?: Record<string, string | string[]>;
			body?: string;
			on?: Readable["on"];
		},
		response: ReturnType<typeof Reply>,
	) => void;
} {
	const plugin = ProjectLogPlugin( projectFile, projectDirectory );
	let handler!: (
		request: {
			method?: string;
			url?: string;
			headers?: Record<string, string | string[]>;
			body?: string;
			on?: Readable["on"];
		},
		response: ReturnType<typeof Reply>,
	) => void;

	( plugin.configureServer as ( server: unknown ) => void )( {
		middlewares: {
			use: ( route: string, use: typeof handler ) => {
				expect( route ).toBe( ProjectLogRoute );
				handler = use;
			},
		},
	} );

	return { plugin, handler };
}

it(
	"publishes one startup record for this project and hides it after "
		+ "its sequence",
	() => {
		const { plugin, handler } = Mount( Moon );
		const first = Reply();

		handler( { method: "GET", url: "/?after=0" }, first );
		const body = JSON.parse( first.body ) as {
			records: {
				Sequence: number;
				Time: string;
				Severity: string;
				Category: string;
				Message: string;
				Project: string;
			}[];
		};

		expect( first.statusCode ).toBe( 200 );
		expect( first.headers ).toEqual( [
			["Content-Type", "application/json; charset=utf-8"],
		] );
		expect( body.records ).toHaveLength( 1 );
		expect( body.records[0] ).toEqual( {
			Sequence: 1,
			Time: expect.stringMatching(
				/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u,
			),
			Severity: "Info",
			Category: "Server",
			Message: "Project server ready",
			Project: Moon,
		} );
		const hidden = Reply();

		handler( { method: "GET", url: "/?after=1" }, hidden );
		expect( JSON.parse( hidden.body ) ).toEqual( {
			records: [],
			dropped: 0,
		} );
		( plugin.configureServer as ( server: unknown ) => void )( {
			middlewares: { use: () => undefined },
		} );
		const again = Reply();

		handler( { method: "GET", url: "/" }, again );
		expect( JSON.parse( again.body ).records ).toHaveLength( 1 );
	},
);

it( "keeps a second project's record on that project's server", () => {
	const moon = Mount( Moon );
	const sun = Mount( Sun );
	const moonReply = Reply();
	const sunReply = Reply();

	moon.handler( { method: "GET" }, moonReply );
	sun.handler( { method: "GET" }, sunReply );
	expect( JSON.parse( moonReply.body ).records[0].Project ).toBe( Moon );
	expect( JSON.parse( sunReply.body ).records[0].Project ).toBe( Sun );
} );

function Batch( count: number, start = 0 ): string {
	return JSON.stringify( {
		records: Array.from( { length: count }, ( _item, index ) => ( {
			Time: "2026-12-05T00:00:00.000Z",
			Severity: "Info",
			Category: "Runtime",
			Message: "n" + ( start + index ),
		} ) ),
	} );
}

it(
	"refuses an empty post and a bad cursor without a shared CORS writer",
	() => {
		const { handler } = Mount( Moon );
		const posted = Reply();

		handler( { method: "POST", url: "/", body: "" }, posted );
		expect( posted.statusCode ).toBe( 400 );
		expect( posted.body ).toBe( "" );
		expect( posted.headers ).toEqual( [] );
		const other = Reply();

		handler( { method: "PUT", url: "/" }, other );
		expect( other.statusCode ).toBe( 405 );
		expect( other.headers.map( ( header ) => header[0] ) )
			.not.toContain( "Access-Control-Allow-Origin" );
		const urls = [
			"/?after=-1",
			"/?after=1.5",
			"/?after=no",
			"/?after=9007199254740993",
			"/?after=" + "9".repeat( 400 ),
		];

		for ( const url of urls ) {
			const rejected = Reply();

			handler( { method: "GET", url }, rejected );
			expect( rejected.statusCode ).toBe( 400 );
			expect( rejected.body ).toBe( "" );
			expect( rejected.headers ).toEqual( [] );
		}
	} );

it(
	"uses the same UTF-8 byte limit for a pre-read body as for a stream",
	() => {
		const { handler } = Mount( Moon );
		const records = Array.from( { length: 32 }, () => ( {
			Time: "2026-12-05", Severity: "Info", Category: "Runtime",
			Message: "界".repeat( 1024 ),
		} ) );
		const body = JSON.stringify( { records } );
		expect( body.length ).toBeLessThan( 65536 );
		expect( Buffer.byteLength( body ) ).toBeGreaterThan( 65536 );
		const reply = Reply();
		handler( { method: "POST", body }, reply );
		expect( reply.statusCode ).toBe( 413 );
		const feed = Reply();
		handler( { method: "GET", url: "/?after=1" }, feed );
		expect( JSON.parse( feed.body ) )
			.toEqual( { records: [], dropped: 0 } );
	},
);

it( "rejects malformed batches without advancing the feed", () => {
	const { handler } = Mount( Moon );
	const good = {
		Time: "2026-12-05",
		Severity: "Info",
		Category: "Runtime",
		Message: "valid",
	};
	const cases = [
		null, [], 42, { records: [null] }, { records: [[]] },
		{ records: [good, { ...good, Time: "" }] },
		{ records: [{ ...good, Severity: 1 }] },
		{ records: [{ ...good, Severity: "Unknown" }] },
		{ records: [{ ...good, Category: "" }] },
		{ records: [{ ...good, Message: "x".repeat( 1025 ) }] },
		{ records: [{ ...good, SourceFile: "Player.ts" }] },
		{ records: [{ ...good, SourceFile: "Player.ts", SourceLine: -1 }] },
		{
			records: [
				{ ...good, SourceFile: "x".repeat( 513 ), SourceLine: 1 },
			],
		},
		{ records: [{ ...good, Stack: "x".repeat( 2049 ) }] },
		{ records: [good, { ...good, Stack: "bad\u0000stack" }] },
		{ records: [{ ...good, Extra: 1 }] },
		{ records: [good], Extra: 1 },
		{ records: [good, { ...good, Origin: "Unknown" }] },
		{ records: [{ ...good, Origin: null }] },
	];

	for ( const value of cases ) {
		const reply = Reply();
		handler( { method: "POST", body: JSON.stringify( value ) }, reply );
		expect( reply.statusCode ).toBe( 400 );
	}
	const empty = Reply();
	handler( { method: "POST" }, empty );
	expect( empty.statusCode ).toBe( 400 );
	for ( const headers of [
		{ origin: "http://localhost" },
		{ origin: "bad-url", host: "localhost" },
		{ "x-cse-log-batch": "11111111-1111-4111-8111-111111111111:1" },
	] ) {
		const reply = Reply();
		handler( { method: "POST", headers, body: Batch( 1 ) }, reply );
		expect( reply.statusCode )
			.toBe( "x-cse-log-batch" in headers ? 400 : 403 );
	}
	const accepted = Reply();
	handler(
		{
			method: "POST",
			headers: { origin: ["http://localhost"], host: ["localhost"] },
			body: Batch( 1 ),
		},
		accepted,
	);
	expect( accepted.statusCode ).toBe( 204 );
	const feed = Reply();
	handler( { method: "GET", url: "/?after=1" }, feed );
	expect( JSON.parse( feed.body ).records ).toEqual( [
		expect.objectContaining( { Sequence: 2, Message: "n0" } ),
	] );
} );

it(
	"bounds streamed bytes and rejects an oversized body atomically",
	async () => {
		const { handler } = Mount( Moon );
		const reply = Reply();
		const stream = Readable.from(
			[Buffer.alloc( 32768, 65 ), Buffer.alloc( 32769, 65 )],
		);
		await new Promise<void>( resolve => {
			const end = reply.end;
			reply.end = body => {
				end( body ); resolve();
			};
			handler( Object.assign( stream, { method: "POST" } ), reply );
		} );
		expect( reply.statusCode ).toBe( 413 );
		const feed = Reply();
		handler( { method: "GET", url: "/?after=1" }, feed );
		expect( JSON.parse( feed.body ) )
			.toEqual( { records: [], dropped: 0 } );
	},
);

it(
	"ignores an empty adapter data notification without changing the batch",
	async () => {
		const { handler } = Mount( Moon );
		const reply = Reply();
		const stream = Readable.from( [Buffer.from( Batch( 1 ) )] );
		await new Promise<void>( resolve => {
			const end = reply.end;
			reply.end = body => {
				end( body ); resolve();
			};
			handler( Object.assign( stream, { method: "POST" } ), reply );
			stream.emit( "data" );
		} );
		expect( reply.statusCode ).toBe( 204 );
		const feed = Reply();
		handler( { method: "GET", url: "/?after=1" }, feed );
		expect( JSON.parse( feed.body ).records ).toEqual( [
			expect.objectContaining( { Sequence: 2, Message: "n0" } ),
		] );
	},
);

it( "stores a same-origin runtime batch on this project only", async () => {
	const moon = Mount( Moon );
	const sun = Mount( Sun );
	const posted = Reply();
	const stream = Readable.from( [Batch( 1 )] );

	await new Promise<void>( ( resolve ) => {
		const end = posted.end.bind( posted );

		posted.end = ( body?: string ) => {
			end( body );
			resolve();
		};
		moon.handler( Object.assign( stream, {
			method: "POST",
			url: "/",
			headers: {
				host: "127.0.0.1:5173",
				origin: "http://127.0.0.1:5173",
			},
		} ), posted );
	} );
	expect( posted.statusCode ).toBe( 204 );
	expect( posted.headers ).toEqual( [] );
	const moonReply = Reply();
	const sunReply = Reply();

	moon.handler( { method: "GET", url: "/?after=1" }, moonReply );
	sun.handler( { method: "GET", url: "/?after=0" }, sunReply );
	expect( JSON.parse( moonReply.body ).records ).toEqual( [{
		Sequence: 2,
		Time: "2026-12-05T00:00:00.000Z",
		Severity: "Info",
		Category: "Runtime",
		Message: "n0",
		Project: Moon,
	}] );
	expect( JSON.parse( sunReply.body ).records ).toHaveLength( 1 );
} );

it(
	"counts records that leave the newest 256 and leaves the other "
		+ "project at zero",
	() => {
		const moon = Mount( Moon );
		const sun = Mount( Sun );
		const refused = Reply();

		moon.handler(
			{ method: "POST", url: "/", body: Batch( 65 ) },
			refused,
		);
		expect( refused.statusCode ).toBe( 400 );
		for ( let start = 0; start < 256; start += 64 ) {
			const posted = Reply();

			moon.handler( {
				method: "POST",
				url: "/",
				body: Batch( 64, start ),
			}, posted );
			expect( posted.statusCode ).toBe( 204 );
		}
		const moonReply = Reply();
		const sunReply = Reply();

		moon.handler( { method: "GET", url: "/?after=0" }, moonReply );
		sun.handler( { method: "GET", url: "/?after=0" }, sunReply );
		const moonBody = JSON.parse( moonReply.body ) as {
			dropped: number;
			records: { Message: string; }[];
		};
		const sunBody = JSON.parse( sunReply.body ) as {
			dropped: number;
			records: { Message: string; }[];
		};

		expect( moonBody.dropped ).toBe( 1 );
		expect( moonBody.records ).toHaveLength( 256 );
		expect( moonBody.records[0]?.Message ).toBe( "n0" );
		expect( moonBody.records.at( -1 )?.Message ).toBe( "n255" );
		expect( sunBody.dropped ).toBe( 0 );
		expect( sunBody.records ).toHaveLength( 1 );
		const again = Reply();

		moon.handler( { method: "GET", url: "/?after=2" }, again );
		expect( JSON.parse( again.body ).dropped ).toBe( 1 );
	},
);

it( "rejects a foreign origin, a dirty record and an oversized body", () => {
	const { handler } = Mount( Moon );
	const foreign = Reply();

	handler( {
		method: "POST",
		url: "/",
		headers: {
			host: "127.0.0.1:5173",
			origin: "https://evil.test",
		},
		body: Batch( 1 ),
	}, foreign );
	expect( foreign.statusCode ).toBe( 403 );
	expect( foreign.headers ).toEqual( [] );
	const dirty = Reply();

	handler( {
		method: "POST",
		url: "/",
		body: JSON.stringify( {
			records: [{
				Time: "2026-12-05T00:00:00.000Z",
				Severity: "Info",
				Category: "Runtime",
				Message: "bad\nline",
				Project: Moon,
			}],
		} ),
	}, dirty );
	expect( dirty.statusCode ).toBe( 400 );
	const wide = Reply();

	handler( { method: "POST", url: "/", body: Batch( 65 ) }, wide );
	expect( wide.statusCode ).toBe( 400 );
	const huge = Reply();

	handler( {
		method: "POST",
		url: "/",
		body: "x".repeat( 65537 ),
	}, huge );
	expect( huge.statusCode ).toBe( 413 );
	const kept = Reply();

	handler( { method: "GET", url: "/" }, kept );
	expect( JSON.parse( kept.body ).records ).toHaveLength( 1 );
} );

it( "keeps the newest 256 records and continues their sequence", () => {
	const { handler } = Mount( Moon );

	for ( let start = 0; start < 256; start += 64 ) {
		const posted = Reply();

		handler(
			{ method: "POST", url: "/", body: Batch( 64, start ) },
			posted,
		);
		expect( posted.statusCode ).toBe( 204 );
	}
	const reply = Reply();

	handler( { method: "GET", url: "/?after=0" }, reply );
	const records = JSON.parse( reply.body ).records as {
		Sequence: number;
		Message: string;
	}[];

	expect( records ).toHaveLength( 256 );
	expect( records[0]?.Sequence ).toBe( 2 );
	expect( records[0]?.Message ).toBe( "n0" );
	expect( records[255]?.Sequence ).toBe( 257 );
	expect( records[255]?.Message ).toBe( "n255" );
} );

function TemporaryProject(): string {
	return mkdtempSync( join( tmpdir(), "cse-server-log-" ) );
}

it( "writes the startup record into the project's Saved/Logs", () => {
	const directory = TemporaryProject();

	try {
		Mount( Moon, directory );
		const path = ProjectServerLogPath( directory );

		const expected = `${ directory.replaceAll( "\\", "/" ) }`
			+ "/Saved/Logs/Server.log";

		expect( path.replaceAll( "\\", "/" ) ).toBe( expected );
		expect( existsSync( path ) ).toBe( true );
		const stored = readFileSync( path, "utf8" )
			.trim()
			.split( "\n" )
			.map( ( line ) => JSON.parse( line ) as { Project: string; } );

		expect( stored ).toHaveLength( 1 );
		expect( stored[0]?.Project ).toBe( Moon );
	}
	finally {
		rmSync( directory, { recursive: true, force: true } );
	}
} );

it(
	"keeps runtime records in a separate project game log and ordered feed",
	() => {
		const moon = TemporaryProject();
		const sun = TemporaryProject();

		try {
			const mounted = Mount( Moon, moon );

			Mount( Sun, sun );
			const startup = readFileSync(
				ProjectServerLogPath( moon ),
				"utf8",
			);
			const posted = Reply();

			mounted.handler(
				{ method: "POST", url: "/", body: Batch( 1 ) },
				posted,
			);
			expect( posted.statusCode ).toBe( 204 );
			expect( readFileSync( ProjectServerLogPath( moon ), "utf8" ) )
				.toBe( startup );
			const moonLog = readFileSync(
				join( moon, "Saved/Logs/Game.log" ),
				"utf8",
			);
			expect( existsSync( join( sun, "Saved/Logs/Game.log" ) ) )
				.toBe( false );

			expect( moonLog ).toContain( "\"Message\":\"n0\"" );
			expect( moonLog ).toContain( Moon.replaceAll( "\\", "\\\\" ) );
			expect( moonLog ).not.toContain( "Project server ready" );
			const feed = Reply();

			mounted.handler( { method: "GET", url: "/?after=1" }, feed );
			expect( JSON.parse( feed.body ).records )
				.toEqual( [JSON.parse( moonLog )] );
		}
		finally {
			rmSync( moon, { recursive: true, force: true } );
			rmSync( sun, { recursive: true, force: true } );
		}
	},
);

it(
	"keeps a managed exception stack on the project that received it",
	() => {
		const moonDirectory = TemporaryProject();
		const sunDirectory = TemporaryProject();
		const stack = "[C#] Mover on \"Cart\": "
			+ "InvalidOperationException: broken at Faulty.Update() "
			+ "in C:/Games/Moon/Source/Player.cs:line 14";

		try {
			const moon = Mount( Moon, moonDirectory );
			const sun = Mount( Sun, sunDirectory );
			const posted = Reply();

			moon.handler( {
				method: "POST",
				url: "/",
				body: JSON.stringify( {
					records: [{
						Time: "2026-12-05T00:00:00.000Z",
						Severity: "Error",
						Category: "Runtime",
						Message: stack,
					}],
				} ),
			}, posted );
			expect( posted.statusCode ).toBe( 204 );
			const quiet = Reply();

			sun.handler(
				{ method: "POST", url: "/", body: Batch( 1 ) },
				quiet,
			);
			expect( quiet.statusCode ).toBe( 204 );
			const moonReply = Reply();
			const sunReply = Reply();

			moon.handler( { method: "GET", url: "/?after=1" }, moonReply );
			sun.handler( { method: "GET", url: "/" }, sunReply );
			const moonRecords = JSON.parse( moonReply.body ).records as {
				Severity: string;
				Category: string;
				Message: string;
				Project: string;
			}[];
			const sunRecords = JSON.parse( sunReply.body ).records as {
				Message: string;
				Project: string;
			}[];

			expect( moonRecords ).toHaveLength( 1 );
			expect( moonRecords[0]?.Severity ).toBe( "Error" );
			expect( moonRecords[0]?.Category ).toBe( "Runtime" );
			expect( moonRecords[0]?.Project ).toBe( Moon );
			expect( moonRecords[0]?.Message )
				.toContain( "InvalidOperationException: broken" );
			expect( moonRecords[0]?.Message ).toContain( "Faulty.Update()" );
			expect( moonRecords[0]?.Message )
				.toContain( "Player.cs:line 14" );
			expect( sunRecords.map( ( record ) => record.Project ) )
				.toEqual( [Sun, Sun] );
			expect( sunRecords.map( ( record ) => record.Message ) )
				.toEqual( ["Project server ready", "n0"] );
			const sunText = JSON.stringify( sunRecords );

			expect( sunText ).not.toContain( "InvalidOperationException" );
			expect( sunText ).not.toContain( "Faulty.Update()" );
			expect( sunText ).not.toContain( "Player.cs:line 14" );
			const moonLog = readFileSync(
				join( moonDirectory, "Saved/Logs/Game.log" ),
				"utf8",
			);
			const sunLog = readFileSync(
				join( sunDirectory, "Saved/Logs/Game.log" ),
				"utf8",
			);
			const moonServer = readFileSync(
				ProjectServerLogPath( moonDirectory ),
				"utf8",
			);

			expect( moonLog ).toContain( "InvalidOperationException: broken" );
			expect( moonLog ).toContain( "Faulty.Update()" );
			expect( moonLog ).toContain( "Player.cs:line 14" );
			expect( moonLog ).toContain( Moon.replaceAll( "\\", "\\\\" ) );
			expect( sunLog ).not.toContain( "InvalidOperationException" );
			expect( sunLog ).not.toContain( "Faulty.Update()" );
			expect( sunLog ).not.toContain( "Player.cs:line 14" );
			expect( moonServer ).not.toContain( "InvalidOperationException" );
		}
		finally {
			rmSync( moonDirectory, { recursive: true, force: true } );
			rmSync( sunDirectory, { recursive: true, force: true } );
		}
	},
);

it( "rolls back an unacknowledged post and accepts a retry", () => {
	const directory = TemporaryProject();

	try {
		const { handler } = Mount( Moon, directory );
		const path = join( directory, "Saved/Logs/Game.log" );
		mkdirSync( path );
		const posted = Reply();

		handler( { method: "POST", url: "/", body: Batch( 1 ) }, posted );
		expect( posted.statusCode ).toBe( 500 );
		const kept = Reply();

		handler( { method: "GET", url: "/" }, kept );
		expect( JSON.parse( kept.body ).records ).toHaveLength( 1 );
		rmSync( path, { recursive: true } );
		const retry = Reply();

		handler( { method: "POST", url: "/", body: Batch( 1 ) }, retry );
		expect( retry.statusCode ).toBe( 204 );
		expect( JSON.parse( readFileSync( path, "utf8" ) ).Sequence ).toBe( 2 );
	}
	finally {
		rmSync( directory, { recursive: true, force: true } );
	}
} );

it(
	"rolls back a failed stack write without touching the other project",
	() => {
		const moonDirectory = TemporaryProject();
		const sunDirectory = TemporaryProject();
		const stack = "[C#] Mover on \"Cart\": "
			+ "InvalidOperationException: broken at Faulty.Update() "
			+ "in C:/Games/Moon/Source/Player.cs:line 14";
		const body = JSON.stringify( {
			records: [{
				Time: "2026-12-05T00:00:00.000Z",
				Severity: "Error",
				Category: "Runtime",
				Message: stack,
			}],
		} );

		try {
			const sun = Mount( Sun, sunDirectory );
			const accepted = Reply();

			sun.handler( { method: "POST", url: "/", body }, accepted );
			expect( accepted.statusCode ).toBe( 204 );
			const sunLog = readFileSync(
				join( sunDirectory, "Saved/Logs/Game.log" ),
				"utf8",
			);
			const moon = Mount( Moon, moonDirectory );
			const blocked = join( moonDirectory, "Saved/Logs/Game.log" );

			mkdirSync( blocked );
			const failed = Reply();

			moon.handler( { method: "POST", url: "/", body }, failed );
			expect( failed.statusCode ).toBe( 500 );
			const moonReply = Reply();
			const sunReply = Reply();

			moon.handler( { method: "GET", url: "/" }, moonReply );
			sun.handler( { method: "GET", url: "/?after=1" }, sunReply );
			const moonRecords = JSON.parse( moonReply.body ).records as {
				Message: string;
				Project: string;
			}[];
			const sunRecords = JSON.parse( sunReply.body ).records as {
				Severity: string;
				Message: string;
				Project: string;
			}[];

			expect( moonRecords ).toHaveLength( 1 );
			expect( moonRecords[0]?.Project ).toBe( Moon );
			expect( moonRecords[0]?.Message ).toBe( "Project server ready" );
			expect( JSON.stringify( moonRecords ) )
				.not.toContain( "InvalidOperationException" );
			expect( sunRecords ).toHaveLength( 1 );
			expect( sunRecords[0]?.Severity ).toBe( "Error" );
			expect( sunRecords[0]?.Project ).toBe( Sun );
			expect( sunRecords[0]?.Message )
				.toContain( "InvalidOperationException: broken" );
			expect( sunRecords[0]?.Message ).toContain( "Faulty.Update()" );
			expect( sunRecords[0]?.Message )
				.toContain( "Player.cs:line 14" );
			expect( readFileSync(
				join( sunDirectory, "Saved/Logs/Game.log" ),
				"utf8",
			) ).toBe( sunLog );
			expect( sunLog ).toContain( "InvalidOperationException: broken" );
			expect( sunLog ).toContain( "Faulty.Update()" );
			expect( sunLog ).toContain( "Player.cs:line 14" );
		}
		finally {
			rmSync( moonDirectory, { recursive: true, force: true } );
			rmSync( sunDirectory, { recursive: true, force: true } );
		}
	},
);

it( "rotates game logs independently of the server startup snapshot", () => {
	const directory = TemporaryProject();

	try {
		const { handler } = Mount( Moon, directory );
		const active = join( directory, "Saved/Logs/Game.log" );
		const previous = join( directory, "Saved/Logs/Game.1.log" );
		const older = join( directory, "Saved/Logs/Game.2.log" );
		const dropped = join( directory, "Saved/Logs/Game.3.log" );
		const startup = JSON.parse(
			readFileSync( ProjectServerLogPath( directory ), "utf8" ),
		) as {
			Sequence: number;
			Time: string;
			Severity: "Info";
			Category: string;
			Message: string;
			Project: string;
		};

		WriteProjectServerLog( directory, [startup] );
		expect( existsSync( previous ) ).toBe( false );
		const posted = Reply();

		handler(
			{ method: "POST", url: "/", body: Batch( 1, 0 ) },
			posted,
		);
		expect( posted.statusCode ).toBe( 204 );
		expect( existsSync( previous ) ).toBe( false );
		expect( readFileSync( active, "utf8" ) ).toContain( "n0" );

		handler(
			{ method: "POST", url: "/", body: Batch( 1, 1 ) },
			Reply(),
		);
		expect( existsSync( older ) ).toBe( false );
		expect( readFileSync( previous, "utf8" ) ).toContain( "n0" );
		expect( readFileSync( previous, "utf8" ) ).not.toContain( "n1" );

		handler(
			{ method: "POST", url: "/", body: Batch( 1, 2 ) },
			Reply(),
		);
		expect( existsSync( dropped ) ).toBe( false );
		expect( readFileSync( older, "utf8" ) ).toContain( "n0" );
		expect( readFileSync( older, "utf8" ) ).not.toContain( "n1" );
		expect( readFileSync( active, "utf8" ) ).toContain( "n2" );
		const warning = Batch( 1 ).replace( "Info", "Warning" );

		handler( { method: "POST", url: "/", body: warning }, Reply() );
		expect( ReadProjectGameLogWarnings( directory, [] ) ).toHaveLength( 1 );
		expect( ReadProjectServerLogWarnings( directory, [] ) ).toEqual( [] );
		expect( existsSync( ProjectServerLogGenerationPath( directory, 1 ) ) )
			.toBe( false );
	}
	finally {
		rmSync( directory, { recursive: true, force: true } );
	}
} );

it(
	"rotates one project's exception stack and leaves the other log",
	() => {
		const moonDirectory = TemporaryProject();
		const sunDirectory = TemporaryProject();
		const stack = "[C#] Mover on \"Cart\": "
			+ "InvalidOperationException: broken at Faulty.Update() "
			+ "in C:/Games/Moon/Source/Player.cs:line 14";
		const stackBody = JSON.stringify( {
			records: [{
				Time: "2026-12-05T00:00:00.000Z",
				Severity: "Error",
				Category: "Runtime",
				Message: stack,
			}],
		} );

		try {
			const moon = Mount( Moon, moonDirectory );
			const sun = Mount( Sun, sunDirectory );
			const accepted = Reply();

			moon.handler(
				{ method: "POST", url: "/", body: stackBody },
				accepted,
			);
			expect( accepted.statusCode ).toBe( 204 );
			const quiet = Reply();

			sun.handler(
				{ method: "POST", url: "/", body: Batch( 1 ) },
				quiet,
			);
			expect( quiet.statusCode ).toBe( 204 );
			const sunLog = readFileSync(
				join( sunDirectory, "Saved/Logs/Game.log" ),
				"utf8",
			);
			const moonActive = join( moonDirectory, "Saved/Logs/Game.log" );
			const moonPrevious = join(
				moonDirectory,
				"Saved/Logs/Game.1.log",
			);
			const moonOlder = join( moonDirectory, "Saved/Logs/Game.2.log" );
			const sunPrevious = join( sunDirectory, "Saved/Logs/Game.1.log" );

			expect( existsSync( moonPrevious ) ).toBe( false );
			moon.handler(
				{ method: "POST", url: "/", body: Batch( 1, 1 ) },
				Reply(),
			);
			const rotated = readFileSync( moonPrevious, "utf8" );
			const active = readFileSync( moonActive, "utf8" );

			expect( rotated ).toContain( "InvalidOperationException: broken" );
			expect( rotated ).toContain( "Faulty.Update()" );
			expect( rotated ).toContain( "Player.cs:line 14" );
			expect( rotated ).not.toContain( "\"Message\":\"n1\"" );
			expect( active ).toContain( "InvalidOperationException: broken" );
			expect( active ).toContain( "\"Message\":\"n1\"" );
			expect( existsSync( moonOlder ) ).toBe( false );
			expect( existsSync( sunPrevious ) ).toBe( false );
			expect( readFileSync(
				join( sunDirectory, "Saved/Logs/Game.log" ),
				"utf8",
			) ).toBe( sunLog );
			expect( sunLog ).not.toContain( "InvalidOperationException" );
			expect( sunLog ).not.toContain( "Faulty.Update()" );
			expect( sunLog ).not.toContain( "Player.cs:line 14" );
			const moonWarnings = ReadProjectGameLogWarnings(
				moonDirectory,
				[],
			);

			expect( moonWarnings ).toHaveLength( 2 );
			expect( moonWarnings[0] ).toContain(
				"InvalidOperationException: broken",
			);
			expect( moonWarnings[1] ).toContain(
				"InvalidOperationException: broken",
			);
			expect( ReadProjectGameLogWarnings( sunDirectory, [] ) )
				.toEqual( [] );
		}
		finally {
			rmSync( moonDirectory, { recursive: true, force: true } );
			rmSync( sunDirectory, { recursive: true, force: true } );
		}
	},
);

it( "reports a warning that has rotated out of the active file", () => {
	const directory = TemporaryProject();

	try {
		const archived = ProjectServerLogGenerationPath( directory, 1 );

		mkdirSync( join( directory, "Saved", "Logs" ), { recursive: true } );
		writeFileSync(
			archived,
			`${ JSON.stringify( {
				Sequence: 2,
				Time: "2026-12-05T00:00:01.000Z",
				Severity: "Error",
				Category: "Runtime",
				Message: "rotated physics",
				Project: Moon,
			} ) }\n`,
			"utf8",
		);
		const found = ReadProjectServerLogWarnings( directory, [] );

		expect( found ).toHaveLength( 1 );
		expect( found[0] ).toContain( "rotated physics" );
	}
	finally {
		rmSync( directory, { recursive: true, force: true } );
	}
} );

it( "keeps the formatted file inside its byte budget", () => {
	const records = Array.from( { length: 300 }, ( _item, index ) => ( {
		Sequence: index + 1,
		Time: "2026-12-05T00:00:00.000Z",
		Severity: "Info" as const,
		Category: "Runtime",
		Message: "Ж".repeat( 1000 ),
		Project: Moon,
	} ) );
	const text = FormatProjectServerLog( records );
	const lines = text.trim().split( "\n" );

	expect( Buffer.byteLength( text ) ).toBeLessThanOrEqual( 262144 );
	expect( text.endsWith( "\n" ) ).toBe( true );
	expect( JSON.parse( lines[0] ?? "{}" ).Sequence ).toBeGreaterThan( 1 );
	expect( JSON.parse( lines.at( -1 ) ?? "{}" ).Sequence ).toBe( 300 );
} );

it( "reports warning and error records and skips a missing file", () => {
	const directory = TemporaryProject();

	try {
		expect( ReadProjectServerLogWarnings( directory, [] ) ).toEqual( [] );
		const path = ProjectServerLogPath( directory );

		mkdirSync( join( directory, "Saved", "Logs" ), { recursive: true } );
		writeFileSync( path, [
			"not json", "null", "[]", "42",
			JSON.stringify( {
				Sequence: 1,
				Time: "2026-12-05T00:00:00.000Z",
				Severity: "Info",
				Category: "Server",
				Message: "Project server ready",
				Project: Moon,
			} ),
			JSON.stringify( {
				Sequence: 2,
				Time: "2026-12-05T00:00:01.000Z",
				Severity: "Error",
				Category: "Runtime",
				Message: "physics missing",
				Project: Moon,
			} ),
			"",
		].join( "\n" ), "utf8" );
		const found = ReadProjectServerLogWarnings( directory, [] );

		expect( found ).toHaveLength( 1 );
		expect( found[0] ).toContain( "physics missing" );
		expect( ReadProjectServerLogWarnings( directory, [/physics/u] ) )
			.toEqual( [] );
	}
	finally {
		rmSync( directory, { recursive: true, force: true } );
	}
} );
