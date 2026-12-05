// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { ServerResponse } from "node:http";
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
		request: { method?: string; url?: string; },
		response: ReturnType<typeof Reply>,
	) => void;
} {
	const plugin = ProjectLogPlugin( projectFile );
	let handler!: (
		request: { method?: string; url?: string; },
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

it( "refuses a post and a bad cursor without a shared CORS writer", () => {
	const { handler } = Mount( Moon );
	const posted = Reply();

	handler( { method: "POST", url: "/" }, posted );
	expect( posted.statusCode ).toBe( 405 );
	expect( posted.body ).toBe( "" );
	expect( posted.headers.map( ( header ) => header[0] ) )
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
