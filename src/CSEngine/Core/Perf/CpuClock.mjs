// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The CPU's clock while the perf harness measures: the reference laptop runs in its quiet mode on purpose, and there
// the same code measures in two modes - its clock at about half of nominal under the stand's light load, or near
// nominal (entities-10k 1770 or 2300 fps; 2026-10-28, `% Processor Performance` sampled during the runs). Each
// scenario's result says at which clock it was measured, so two runs compare only at the same one.
//
// Windows only (typeperf, built in): elsewhere there is no clock to tell (null).

import { spawn } from "node:child_process";

const Counter = "\\Processor Information(_Total)\\% Processor Performance";

/**
 * A line of typeperf's CSV output: its time (ms since the epoch, local) and the percent of nominal clock, or null
 * for the header and lines it could not read.
 */
export function ParseCounterLine( line ) {
	const match = /^"(\d\d)\/(\d\d)\/(\d{4}) (\d\d):(\d\d):(\d\d)\.(\d+)","([\d.]+)"/.exec( line.trim() );
	if ( !match ) {
		return null;
	}
	const [ , month, day, year, hours, minutes, seconds, fraction, value ] = match;
	const at = new Date(
		Number( year ), Number( month ) - 1, Number( day ), Number( hours ), Number( minutes ), Number( seconds ),
		Math.round( Number( `0.${ fraction }` ) * 1000 ),
	).getTime();
	return { at, percent: Number( value ) };
}

/** The mean percent of the samples taken from `from` to `to` (ms), or null when there is none. */
export function AverageClock( samples, from, to ) {
	const inside = samples.filter( ( sample ) => sample.at >= from && sample.at <= to );
	if ( inside.length === 0 ) {
		return null;
	}
	return Math.round( inside.reduce( ( sum, sample ) => sum + sample.percent, 0 ) / inside.length );
}

/**
 * Samples the clock every second until Stop: `Average( from, to )` of a span (ms since the epoch). Null where the
 * counter is not there (not Windows).
 */
export function StartCpuClock( platform = process.platform, run = spawn ) {
	if ( platform !== "win32" ) {
		return null;
	}
	const samples = [];
	const child = run( "typeperf", [ Counter, "-si", "1" ], { stdio: [ "ignore", "pipe", "ignore" ], windowsHide: true } );
	let rest = "";
	child.stdout.setEncoding( "utf8" );
	child.stdout.on( "data", ( chunk ) => {
		const lines = ( rest + chunk ).split( /\r?\n/ );
		rest = lines.pop();
		for ( const line of lines ) {
			const sample = ParseCounterLine( line );
			if ( sample ) {
				samples.push( sample );
			}
		}
	} );
	// (a machine without the counter: no samples, every average null)
	child.on( "error", () => undefined );
	return {
		Average: ( from, to ) => AverageClock( samples, from, to ),
		Stop: () => child.kill(),
	};
}
