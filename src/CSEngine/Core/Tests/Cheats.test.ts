// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
	CheatsChannel,
	CSCheatsService,
} from "../Source/Engine/Services/CheatsService";
import {
	CSDevConsoleBridge,
} from "../Source/Workers/OrchestratorUtils/DevConsoleBridge";
import { SetPageConsole } from "../Source/Engine/Core/PageUi";
import {
	Trace,
	ETraceKind,
	TraceStride,
} from "../Source/Engine/Diagnostics/Trace";
import { Logger } from "../Source/Logging/Logger";
import { SplitError } from "../Source/Engine/Diagnostics/TraceAnalysis";

/**
 * Two ends of a channel, as the logic worker and the page see the engine's
 * CSChannelHub.
 */
function Link() {
	type Handler = ( payload: unknown ) => void;
	const sides = {
		logic: new Map<string, Handler[]>(),
		page: new Map<string, Handler[]>(),
	};
	const end = (
		own: Map<string, Handler[]>,
		other: Map<string, Handler[]>,
	) => ( {
		Post: vi.fn( ( channel: string, payload: unknown ) => {
			for ( const handler of other.get( channel )
				?? [] ) {
				handler( structuredClone( payload ) );
			}
		} ),
		On: ( channel: string, handler: Handler ) => {
			own.set( channel, [...own.get( channel ) ?? [], handler] );
			return () => undefined;
		},
	} );

	return {
		Logic: end( sides.logic, sides.page ),
		Page: end( sides.page, sides.logic ),
	};
}

function Bridge() {
	const worker = () => ( { postMessage: vi.fn() } );

	return new CSDevConsoleBridge(
		{
			RenderWorker: worker(),
			GameLogicWorker: worker(),
			UiWorker: worker(),
			PhysicsWorker: null,
			PhysicsRemote: false,
			AudioWorker: null,
			SdfWorker: null,
		},
		() => undefined,
		{
			addEventListener: vi.fn(),
			cseDesktop: undefined,
			fetch: vi.fn(),
			Download: vi.fn(),
			Storage: null,
			Title: "Game",
		},
	);
}

describe( "the game's cheats", () => {
	afterEach( () => {
		SetPageConsole( null );
		Trace.Stop();
	} );

	it(
		"are console commands that run in the game logic and say what they did",
		() => {
			const link = Link();
			const cheats = new CSCheatsService( link.Logic );
			let god = false;

			cheats.Add( "God", "Toggles taking no damage.", () => {
				god = !god;
				return `God mode ${ god ? "on" : "off" }`;
			} );
			const bridge = Bridge();

			bridge.LinkCheats( link.Page );
			// the page asked for the list it missed
			expect( bridge.Console.Complete( "god" )[0] )
				.toMatchObject(
					{
						Command: "God",
						Help: "Toggles taking no damage. (a cheat)",
					},
				);
			bridge.Console.Submit( "god" );
			expect( god ).toBe( true );
			expect( bridge.Console.Lines.at( -1 )!.Text ).toBe( "God mode on" );
			// one added later, then one taken away
			const remove = cheats.Add(
				"Give",
				"give <item> <count>",
				( args ) => [`gave ${ args[1] } ${ args[0] }`, "ok"],
			);

			bridge.Console.Submit( "give gold 100" );
			expect(
				bridge.Console.Lines.slice( -2 ).map( ( line ) => line.Text ),
			)
				.toEqual( ["gave 100 gold", "ok"] );
			remove();
			remove();
			bridge.Console.Submit( "give gold 1" );
			expect( bridge.Console.Lines.at( -1 )!.Text )
				.toBe( "Command not recognized: give gold 1" );
			expect( cheats.Names ).toEqual( ["God"] );
			// a cheat replaced keeps the first's remover from taking the new
			// one
			const first = cheats.Add( "Ghost", "", () => undefined );

			cheats.Add( "ghost", "", () => "boo" );
			first();
			expect( cheats.Run( "GHOST" ) ).toEqual( ["boo"] );
			// another message on the channel is not the bridge's
			link.Logic.Post(
				CheatsChannel,
				{ Op: "run", Id: 1, Name: "x", Args: [] },
			);
			// and a result is not the game logic's to take
			link.Page.Post( CheatsChannel, { Op: "result", Id: 1, Lines: [] } );
			expect( cheats.Names ).toEqual( ["God", "ghost"] );
		},
	);

	it( "say why they couldn't, and run nothing unknown", () => {
		const cheats = new CSCheatsService( undefined, true );

		cheats.Add( "Crash", "", () => {
			throw new Error( "no world" );
		} );
		cheats.Add( "Quiet", "", () => undefined );
		expect( cheats.Run( "crash" ) ).toEqual( ["Crash failed: no world"] );
		expect( cheats.Run( "quiet" ) ).toEqual( [] );
		expect( cheats.Run( "nope" ) ).toEqual( ["No such cheat: nope"] );
	} );

	it( "are not there in a Prod build", () => {
		const link = Link();
		const cheats = new CSCheatsService( link.Logic, false );
		const run = vi.fn();

		cheats.Add( "God", "", run )();
		expect( cheats.Names ).toEqual( [] );
		expect( link.Logic.Post ).not.toHaveBeenCalled();
	} );
} );

describe( "errors in the profiler's recording", () => {
	afterEach( () => {
		Trace.Stop();
	} );

	it( "keep every error the logger logs, with its stack", () => {
		const console = vi.spyOn( globalThis.console, "error" )
			.mockImplementation( () => undefined );

		Trace.Start();
		Logger.LogError( "the save failed" );
		const error = new Error( "boom" );

		error.stack =
			"Error: boom\n    at Tick (http://x/assets/1a2b.js:1:200)";
		Logger.LogException( error, "[Render] frame" );
		Logger.LogException( "plain" );
		const trace = Trace.Stop();
		const errors: string[] = [];

		for ( let i = 0; i < trace.Events.length; i += TraceStride ) {
			if ( trace.Events[i] === ETraceKind.Error ) {
				errors.push( trace.Names[trace.Events[i + 1]!]! );
			}
		}
		expect( errors )
			.toEqual(
				[
					"the save failed",
					"[Render] frame\nError: boom\n    at Tick "
						+ "(http://x/assets/1a2b.js:1:200)",
					"plain",
				],
			);
		console.mockRestore();
	} );

	it( "split into the message and the stack's frames", () => {
		expect(
			SplitError(
				"[Render] frame\nError: boom\n    at Tick (a.js:1:2)\n    at "
					+ "b.js:3:4",
			),
		).toEqual( {
			Message: "[Render] frame\nError: boom",
			Stack: ["at Tick (a.js:1:2)", "at b.js:3:4"],
		} );
	} );
} );
