// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The hitch trace: what ran in each thread when a frame took long. The harness (Run.mjs --trace) records a Chromium
// trace of a scenario (every process and thread: the page, the game's workers, the GPU process) and this reads it:
// the long top-level tasks of each thread and what took their time inside (a GC, a shader compile, a script function,
// a GPU command). Pure functions: tested in Tests/PerfTrace.test.ts.

/**
 * The trace categories that show tasks, script calls, GCs and the GPU process's work - and no more: at thousands of
 * frames a second the verbose ones ("disabled-by-default-devtools.timeline", "v8.execute", "gpu.service") made a
 * 700 MB trace of 13 seconds.
 */
export const TraceCategories = [ "toplevel", "devtools.timeline", "v8", "blink.user_timing", "gpu" ];

/** What LongTasks needs of an event: the rest of a trace is dropped as it is read. */
function Compact( event ) {
	if ( event.ph !== "X" && event.ph !== "M" ) {
		return null;
	}
	const data = event.args?.data;
	const args = event.ph === "M"
		? { name: event.args?.name }
		: data && ( data.url || data.functionName )
			? { data: { url: data.url, functionName: data.functionName, lineNumber: data.lineNumber } }
			: undefined;
	return { ph: event.ph, name: event.name, pid: event.pid, tid: event.tid, ts: event.ts, dur: event.dur, args };
}

/**
 * The events of a Chromium trace file (`{ "traceEvents": [ ... ] }` or a bare array) read one by one from its bytes:
 * a trace can be larger than the longest string JavaScript makes, so it is never turned into one. Only the complete
 * events ("X") and the names ("M") are kept.
 */
export function ParseTraceEvents( bytes ) {
	const Quote = 0x22, Backslash = 0x5c, OpenBrace = 0x7b, CloseBrace = 0x7d, OpenBracket = 0x5b, CloseBracket = 0x5d;
	const key = Buffer.from( "\"traceEvents\"" );
	const at = bytes.indexOf( key );
	let i = bytes.indexOf( OpenBracket, at < 0 ? 0 : at + key.length );
	const events = [];

	if ( i < 0 ) {
		return events;
	}
	let depth = 0;
	let start = -1;
	let inString = false;

	for ( i += 1; i < bytes.length; i++ ) {
		const byte = bytes[i];
		if ( inString ) {
			if ( byte === Backslash ) {
				i++;
			}
			else if ( byte === Quote ) {
				inString = false;
			}
			continue;
		}
		if ( byte === Quote ) {
			inString = true;
		}
		else if ( byte === OpenBrace || byte === OpenBracket ) {
			if ( depth === 0 ) {
				start = i;
			}
			depth++;
		}
		else if ( byte === CloseBrace || byte === CloseBracket ) {
			if ( depth === 0 ) {
				break; // the end of the events
			}
			depth--;
			if ( depth === 0 ) {
				const event = Compact( JSON.parse( bytes.toString( "utf8", start, i + 1 ) ) );
				if ( event ) {
					events.push( event );
				}
			}
		}
	}
	return events;
}

/** A task on a thread's own loop (what a frame is made of). */
const TopLevel = new Set( [ "RunTask", "ThreadControllerImpl::RunTask", "ThreadPool_RunTask" ] );

/** The script a thread runs, short: "assets/RenderWorker-1a2b.js" -> "RenderWorker". */
export function ScriptName( url ) {
	const file = String( url ).split( /[?#]/ )[0].split( "/" ).pop() ?? "";
	// (Vite's hash: 8 characters of base64url, a dash among them at times)
	return file.replace( /\.[cm]?js$/, "" ).replace( /-(?:[A-Za-z0-9_-]{8}|[A-Za-z0-9_]{6,})$/, "" );
}

/**
 * Names every thread of the trace: the process and thread names Chromium gives them, and for a worker the script it
 * runs (all workers are "DedicatedWorker thread"; the script tells the render worker from the physics one).
 */
export function ThreadNames( events ) {
	const processes = new Map();
	const threads = new Map();
	const scripts = new Map();

	for ( const event of events ) {
		const key = `${ event.pid }:${ event.tid }`;
		if ( event.ph === "M" && event.name === "process_name" ) {
			processes.set( event.pid, event.args?.name ?? "" );
		}
		else if ( event.ph === "M" && event.name === "thread_name" ) {
			threads.set( key, event.args?.name ?? "" );
		}
		const url = event.args?.data?.url;
		if ( url && !scripts.has( key ) && ( event.name === "EvaluateScript" || event.name === "FunctionCall" ) ) {
			scripts.set( key, ScriptName( url ) );
		}
	}
	const names = new Map();
	for ( const [ key, thread ] of threads ) {
		const process = processes.get( Number( key.split( ":" )[0] ) ) ?? "";
		const script = scripts.get( key );
		names.set( key, script && /Worker/.test( thread ) ? script : `${ process } ${ thread }`.trim() );
	}
	return names;
}

/** What an event inside a task is called in the report: a script call by its function. */
function Label( event ) {
	const data = event.args?.data;
	if ( event.name === "FunctionCall" && data ) {
		return `FunctionCall ${ data.functionName || "(anonymous)" } (${ ScriptName( data.url ?? "" ) }:${ data.lineNumber ?? "?" })`;
	}
	return event.name;
}

/**
 * The long tasks of every thread (at least `minMs` long), longest first, each with the events that took the most of
 * it (inclusive time: a GC inside a script call counts in both) - at most `limit` tasks and `inside` events each.
 */
export function LongTasks( events, minMs = 8, limit = 12, inside = 5 ) {
	const names = ThreadNames( events );
	const byThread = new Map();

	for ( const event of events ) {
		if ( event.ph !== "X" || typeof event.dur !== "number" ) {
			continue;
		}
		const key = `${ event.pid }:${ event.tid }`;
		let list = byThread.get( key );
		if ( !list ) {
			list = [];
			byThread.set( key, list );
		}
		list.push( event );
	}
	const tasks = [];
	// (a loop: a trace holds millions of events, more than a spread takes)
	let origin = Infinity;
	for ( const event of events ) {
		if ( typeof event.ts === "number" && event.ts > 0 && event.ts < origin ) {
			origin = event.ts;
		}
	}

	for ( const [ key, list ] of byThread ) {
		for ( const task of list ) {
			if ( !TopLevel.has( task.name ) || task.dur < minMs * 1000 ) {
				continue;
			}
			const end = task.ts + task.dur;
			const totals = new Map();
			for ( const event of list ) {
				if ( event === task || TopLevel.has( event.name ) || event.ts < task.ts || event.ts + event.dur > end ) {
					continue;
				}
				const label = Label( event );
				totals.set( label, ( totals.get( label ) ?? 0 ) + event.dur );
			}
			tasks.push( {
				thread: names.get( key ) ?? key,
				ms: Number( ( task.dur / 1000 ).toFixed( 1 ) ),
				atMs: Number( ( ( task.ts - origin ) / 1000 ).toFixed( 0 ) ),
				inside: [ ...totals ].sort( ( a, b ) => b[1] - a[1] ).slice( 0, inside )
					.map( ( [ name, dur ] ) => ( { name, ms: Number( ( dur / 1000 ).toFixed( 1 ) ) } ) ),
			} );
		}
	}
	return tasks.sort( ( a, b ) => b.ms - a.ms ).slice( 0, limit );
}

/** One report line per long task: "RenderWorker 46.7 ms at 1 200 ms: V8.GC_MC 30 ms, FunctionCall Draw 12 ms". */
export function DescribeTasks( tasks ) {
	return tasks.map( ( task ) => `${ task.thread } ${ task.ms } ms at ${ task.atMs } ms: ${
		task.inside.length === 0 ? "(nothing traced inside)" : task.inside.map( ( e ) => `${ e.name } ${ e.ms } ms` ).join( ", " ) }` );
}
