// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSConsoleManager, IConsoleOutput } from "./ConsoleManager";
import { Stats } from "./ConsoleStats";
import type { CSConsoleTrace } from "./ConsoleTrace";
import { RegisterMemoryCommands } from "./ConsoleMemoryCommands";
import type { IDevConsoleHost } from "./DevConsole";

export function RegisterConsoleCommands(
	manager: CSConsoleManager,
	host: IDevConsoleHost,
	recording: CSConsoleTrace,
	stat: ( args: string[], output: IConsoleOutput ) => void,
): void {
	manager.AddCommand( {
		Name: "stat",
		Help: "Toggles a stat overlay: stat fps, stat unit, stat none...",
		Arguments: Stats,
		Execute: ( args, output ) => stat( args, output ),
	} );
	manager.AddCommand( {
		Name: "Trace.Start",
		Help: "Starts recording a trace of every thread for the profiler.",
		Execute: ( _, output ) => recording.Start( output, "trace" ),
	} );
	manager.AddCommand( {
		Name: "Trace.Stop",
		Help: "Stops the trace and saves it (.csetrace) for the profiler.",
		Execute: ( _, output ) => void recording.Stop( output ),
	} );
	manager.AddCommand( {
		Name: "Trace.Status",
		Help: "Says whether a trace is recording.",
		Execute: ( _, output ) => recording.Status( output ),
	} );
	manager.AddCommand( {
		Name: "Trace.Bookmark",
		Help: "Marks this moment in the trace: Trace.Bookmark <name>.",
		Execute: ( args, output ) => recording.Bookmark(
			args, output,
		),
	} );
	manager.AddCommand( {
		Name: "StartFPSChart",
		Help: "Starts gathering frame times for an FPS chart.",
		Execute: ( _, output ) => recording.Start(
			output, "fpschart",
		),
	} );
	manager.AddCommand( {
		Name: "StopFPSChart",
		Help: "Stops the FPS chart and prints it.",
		Execute: ( _, output ) => void recording.Stop(
			output, "fpschart",
		),
	} );
	RegisterMemoryCommands( manager, host );
	manager.AddCommand( {
		Name: "help",
		Help: "Lists every console command and variable.",
		Execute: ( _, output ) => {
			for ( const line of manager.Describe() ) {
				output.Log( line );
			}
		},
	} );
	const send = ( value: string, name: string ) => host.Hub.Set(
		name,
		value,
	);

	manager.AddVariable( {
		Name: "t.MaxFPS",
		Help: "Caps the frame rate (0: no cap).",
		Value: "0",
		Changed: ( value ) => send( value, "t.MaxFPS" ),
	} );
	manager.AddVariable( {
		Name: "r.GpuTime",
		Help:
			"1: the GPU's time of each frame is measured (timestamp "
				+ "queries, WebGPU) and recorded as a \"gpu\" span while "
				+ "the profiler records.",
		Value: "0",
		Changed: ( value ) => send( value, "r.GpuTime" ),
	} );
	manager.AddVariable( {
		Name: "r.VSync",
		Help:
			"0: frames as fast as the GPU takes them; 1: at the display's "
				+ "rate.",
		Value: "1",
		Changed: ( value ) => send( value, "r.VSync" ),
	} );
	manager.AddVariable( {
		Name: "t.TargetFrameTimeThreshold",
		Help:
			"The target frame time (in ms); values below this will be "
				+ "drawn in green, values above will be yellow or red "
				+ "depending on the severity.",
		Value: ( 1000 / 600 ).toFixed( 2 ),
	} );
	manager.AddVariable( {
		Name: "t.UnacceptableFrameTimeThreshold",
		Help:
			"The frame time theshold for what is considered completely "
				+ "unacceptable (in ms); values above this will be drawn "
				+ "as red.",
		Value: ( 1000 / 144 ).toFixed( 2 ),
	} );
	manager.AddVariable( {
		Name: "t.HitchFrameTimeThreshold",
		Help: "Definition of a hitchy frame (in ms).",
		Value: ( 1000 / 60 ).toFixed( 2 ),
	} );
}
