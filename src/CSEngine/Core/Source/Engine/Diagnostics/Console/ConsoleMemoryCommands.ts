// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSConsoleManager, IConsoleOutput } from "./ConsoleManager";
import { FormatBytes } from "./ConsoleStats";
import type { IDevConsoleHost } from "./DevConsole";

type IMemoryCommandHost = Pick<IDevConsoleHost, "Hub" | "CollectGarbage">;

export function RegisterMemoryCommands(
	manager: CSConsoleManager, host: IMemoryCommandHost,
): void {
	manager.AddCommand( {
		Name: "MemReport",
		Help:
			"Prints every thread's memory (JS heap, WASM, GPU objects, "
				+ "counts).",
		Execute: ( _, output ) => void MemReport( host, output ),
	} );
	manager.AddCommand( {
		Name: "obj",
		Help: "obj gc: collects garbage now (where the host can).",
		Arguments: [{ Name: "gc", Help: "Collect garbage." }],
		Execute: ( args, output ) => {
			if ( ( args[0] ?? "" ).toLowerCase() !== "gc" ) {
				output.Log( "Usage: obj gc" );
				return;
			}
			void CollectGarbage( host, output );
		},
	} );
	manager.AddCommand( {
		Name: "gc.CollectGarbage",
		Help: "Collects garbage now (where the host can).",
		Execute: ( _, output ) => void CollectGarbage( host, output ),
	} );
}

async function MemReport(
	host: IMemoryCommandHost, output: IConsoleOutput,
): Promise<void> {
	output.Log( "MemReport: begin" );
	for ( const { Thread, Gauges } of await host.Hub.Memory() ) {
		output.Log( `[${ Thread }]` );
		for ( const [name, value] of Object.entries( Gauges ) ) {
			const shown = name.startsWith( "Memory." )
				? FormatBytes( value ) : value;

			output.Log( `  ${ name }: ${ shown }` );
		}
	}
	output.Log( "MemReport: end" );
}

async function CollectGarbage(
	host: IMemoryCommandHost, output: IConsoleOutput,
): Promise<void> {
	const collected = await host.CollectGarbage?.() ?? false;

	output.Log(
		collected
			? "Collecting garbage: done."
			: "Collecting garbage: this browser does not let a page "
				+ "ask for it.",
	);
}
