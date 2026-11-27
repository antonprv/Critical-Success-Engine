// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { describe, expect, it } from "vitest";
import {
	CSConsoleManager,
} from "../Source/Engine/Diagnostics/Console/ConsoleManager";

function Console(): {
	Manager: CSConsoleManager;
	Lines: string[];
	Run( line: string ): string[];
	Calls: string[][];
} {
	const manager = new CSConsoleManager( 3 );
	const lines: string[] = [];
	const calls: string[][] = [];

	manager.AddCommand( {
		Name: "stat",
		Help: "Shows a stat overlay.",
		Arguments: [
			{ Name: "fps", Help: "Average FPS." },
			{ Name: "unit", Help: "Frame times." },
		],
		Execute: ( args, output ) => {
			calls.push( args );
			output.Log( `stat ${ args.join( "," ) }` );
		},
	} );
	manager.AddCommand( {
		Name: "Trace.Start", Help: "Starts recording.",
		Execute: () => calls.push( ["trace"] ),
	} );
	return {
		Manager: manager,
		Lines: lines,
		Calls: calls,
		Run: ( line ) => {
			lines.length = 0;
			manager.Execute( line, { Log: ( text ) => lines.push( text ) } );
			return [...lines];
		},
	};
}

describe( "ConsoleManager", () => {
	it(
		"runs commands by name in any case, with their arguments and `|`",
		() => {
			const console = Console();

			expect( console.Run( "STAT fps  |  stat unit |" ) ).toEqual(
				["Cmd: STAT fps  |  stat unit |", "stat fps", "stat unit"],
			);
			expect( console.Calls ).toEqual( [["fps"], ["unit"]] );
			expect( console.Run( "trace.start" ) )
				.toEqual( ["Cmd: trace.start"] );
			expect( console.Run( "   " ) ).toEqual( [] );
			expect( console.Run( "nope 1" ) ).toEqual(
				["Cmd: nope 1", "Command not recognized: nope 1"],
			);
		},
	);

	it( "explains a command with `?`", () => {
		const console = Console();

		expect( console.Run( "stat ?" ) ).toEqual(
			["Cmd: stat ?", "HELP for 'stat':", "Shows a stat overlay."],
		);
		expect( console.Run( "stat?" ).slice( 1 ) ).toEqual(
			["HELP for 'stat':", "Shows a stat overlay."],
		);
		expect( console.Calls ).toEqual( [] );
	} );

	it( "shows, sets and explains variables as Unreal does", () => {
		const console = Console();
		const changed: string[] = [];
		const maxFps = console.Manager.AddVariable( {
			Name: "t.MaxFPS",
			Help: "Caps the frame rate (0: no cap).",
			Value: "0",
			Changed: ( value ) => changed.push( value ),
		} );

		console.Manager.AddVariable( {
			Name: "r.Backend", Help: "The GPU backend.", Value: "WebGPU",
			ReadOnly: true,
		} );
		expect( console.Run( "t.maxfps" ).slice( 1 ) ).toEqual(
			["t.MaxFPS = \"0\"      LastSetBy: Constructor"],
		);
		expect( console.Run( "t.MaxFPS 120" ).slice( 1 ) ).toEqual(
			["t.MaxFPS = \"120\""],
		);
		expect( console.Run( "t.MaxFPS \"60\"" ).slice( 1 ) ).toEqual(
			["t.MaxFPS = \"60\""],
		);
		expect( maxFps.Value ).toBe( "60" );
		expect( changed ).toEqual( ["120", "60"] );
		expect( console.Run( "t.MaxFPS ?" ).slice( 1 ) ).toEqual( [
			"HELP for 't.MaxFPS':",
			"Caps the frame rate (0: no cap).",
			"t.MaxFPS = \"60\"      LastSetBy: Console",
		] );
		expect( console.Run( "r.Backend?" ).slice( 1, 2 ) ).toEqual(
			["HELP for 'r.Backend'(ReadOnly):"],
		);
		expect( console.Run( "r.Backend WebGL" ).slice( 1 ) ).toEqual(
			["Error: r.Backend is read only!"],
		);
		expect( console.Manager.Set( "T.MAXFPS", "30" ) ).toBe( true );
		expect( maxFps.SetBy ).toBe( "Code" );
		expect( console.Manager.Set( "missing", "1" ) ).toBe( false );
		expect( console.Manager.Variable( "r.backend" )?.Value )
			.toBe( "WebGPU" );
	} );

	it(
		"completes with every word typed, commands that start with it first",
		() => {
			const console = Console();

			console.Manager.AddVariable(
				{ Name: "t.MaxFPS", Help: "Cap.", Value: "0" },
			);
			expect( console.Manager.Complete( "stat f" ) ).toEqual( [
				{ Command: "stat fps", Help: "Average FPS.", Kind: "command" },
			] );
			expect(
				console.Manager.Complete( "fps" ).map( ( c ) => c.Command ),
			)
				.toEqual( ["stat fps", "t.MaxFPS"] );
			expect(
				console.Manager.Complete( "t." )
					.map( ( c ) => [c.Command, c.Kind] ),
			)
				.toEqual( [["t.MaxFPS", "variable"]] );
			expect( console.Manager.Complete( "st" ).map( ( c ) => c.Command ) )
				.toEqual( ["stat", "stat fps", "stat unit", "Trace.Start"] );
		},
	);

	it(
		"keeps a short history without repeats and offers it for an empty line",
		() => {
			const console = Console();

			console.Run( "stat fps" );
			console.Run( "stat unit" );
			console.Run( "stat fps" );
			console.Run( "trace.start" );
			console.Run( "nope" );
			expect( console.Manager.History ).toEqual(
				["stat fps", "trace.start", "nope"],
			);
			expect( console.Manager.Complete( "" ).map( ( c ) => c.Command ) )
				.toEqual( ["nope", "trace.start", "stat fps"] );
			expect( console.Manager.Complete( " " )[0]!.Kind )
				.toBe( "history" );
			console.Manager.LoadHistory( ["a", "b", "a"] );
			expect( console.Manager.History ).toEqual( ["b", "a"] );
		},
	);

	it( "describes everything for help, sorted", () => {
		const console = Console();

		console.Manager.AddVariable(
			{ Name: "t.MaxFPS", Help: "Cap.", Value: "0" },
		);
		expect( console.Manager.Describe() ).toEqual( [
			"stat - Shows a stat overlay.",
			"t.MaxFPS = \"0\" - Cap.",
			"Trace.Start - Starts recording.",
		] );
	} );
} );
