// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { expect, it } from "vitest";

import {
	ProjectLogPlugin,
	ProjectLogRoute,
} from "../BuildTools/ProjectLogPlugin";

const Moon = "C:/Games/Moon/Moon.cseproject";
const Sun = "D:\\Games\\Sun\\Sun.cseproject";

function Reply(): Pick<ServerResponse, "statusCode" | "setHeader" | "end"> & {
	body: string;
	headers: [string, string][];
} {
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

function Mount( projectFile: string ): {
	plugin: ReturnType<typeof ProjectLogPlugin>;
	handler: (
		request: {
			method?: string;
			url?: string;
			headers?: Record<string, string>;
			body?: string;
			on?: Readable["on"];
		},
		response: ReturnType<typeof Reply>,
	) => void;
} {
	const plugin = ProjectLogPlugin( projectFile );
	let handler!: (
		request: {
			method?: string;
			url?: string;
			headers?: Record<string, string>;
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
		expect( JSON.parse( hidden.body ) ).toEqual( { records: [] } );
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
