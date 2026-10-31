// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// What only DevTools sees, for the developer console's profiler on the desktop: every thread's garbage collections
// (a Chromium trace of the page's process: MinorGC / MajorGC with the heap before and after) and what was allocated -
// and so collected - where (DevTools' sampling heap profiler in the page and in every worker). The Electron shell
// (ProjectRunner's electron-main.cjs) runs it in its main process, copied next to the site as profiler/; the page gets
// the result (the .csetrace's Host) back over IPC. Pure but for the two objects it is handed: tested in
// Tests/HostProfile.test.ts.

import { readFile, rm } from "node:fs/promises";
import { ParseTraceEvents, ScriptName, ThreadNames } from "./Trace.mjs";

/** The categories with the collections in them, and not much else (the stand's, without the GPU's and the tasks'). */
export const GcCategories = [ "devtools.timeline", "v8" ];

/** The name a trace gives a collection -> the profiler's kind. */
const GcKinds = new Map( [ [ "MinorGC", "Minor" ], [ "MajorGC", "Major" ], [ "V8.GCScavenger", "Minor" ], [ "V8.GCCompactor", "Major" ] ] );

/** What the page calls right after the recording starts: its trace event ties the trace's clock to the epoch. */
export const SyncFunction = "cseTraceSync";

/** The engine's name of a Chromium thread: a worker by its script (RenderWorker -> Render), the page's own "Main". */
export function EngineThread( name ) {
	if ( /CrRendererMain/.test( name ) ) {
		return "Main";
	}
	const script = ScriptName( name );
	if ( /Worker$/.test( script ) ) {
		return script.replace( /Worker$/, "" );
	}
	// a hardened build's worker: its script's hash (the profiler maps it to the thread)
	return /^https?:|\.m?js$/.test( name ) ? script : name;
}

/** Where the page's sync call is in the trace (its microseconds), or null. */
export function SyncPoint( events ) {
	const sync = events.find( ( event ) => event.name === "FunctionCall" && event.args?.data?.functionName === SyncFunction );
	return sync ? sync.ts : null;
}

/**
 * The collections of every thread, oldest first, in the profiler's time (epoch ms): the trace's clock is set by the
 * sync point (`syncTs` microseconds = `syncEpoch` ms); MinorGC/MajorGC when the trace has them, V8's own events if not.
 */
export function GcEvents( events, syncTs, syncEpoch ) {
	const names = ThreadNames( events );
	const timeline = events.some( ( event ) => event.name === "MinorGC" || event.name === "MajorGC" );
	const collections = [];

	for ( const event of events ) {
		const kind = GcKinds.get( event.name );
		if ( !kind || event.ph !== "X" || timeline !== ( event.name === "MinorGC" || event.name === "MajorGC" ) ) {
			continue;
		}
		const thread = names.get( `${ event.pid }:${ event.tid }` ) ?? `${ event.pid }:${ event.tid }`;
		collections.push( {
			Thread: EngineThread( thread ),
			Start: syncEpoch + ( event.ts - syncTs ) / 1000,
			Ms: ( event.dur ?? 0 ) / 1000,
			Kind: kind,
			HeapBefore: event.args?.usedHeapSizeBefore ?? 0,
			HeapAfter: event.args?.usedHeapSizeAfter ?? 0,
		} );
	}
	return collections.sort( ( a, b ) => a.Start - b.Start );
}

/**
 * Where a thread allocated in the recording, most bytes first (DevTools' sampling heap profile, collected objects
 * included: in a game's frame loop that is its garbage) - `function file:line`, bytes and samples.
 */
export function CollectedSites( profile, thread, top = 40 ) {
	const counts = new Map();
	for ( const sample of profile.samples ?? [] ) {
		counts.set( sample.nodeId, ( counts.get( sample.nodeId ) ?? 0 ) + 1 );
	}
	const sites = new Map();
	const walk = ( node ) => {
		if ( node.selfSize > 0 ) {
			const frame = node.callFrame;
			const file = frame.url?.split( /[?#]/u )[0]?.split( /[/\\]/u ).pop() || "(native)";
			const site = `${ frame.functionName || "(anonymous)" } ${ file }:${ frame.lineNumber + 1 }:${ ( frame.columnNumber ?? 0 ) + 1 }`;
			const entry = sites.get( site ) ?? { Thread: thread, Site: site, Bytes: 0, Count: 0 };
			entry.Bytes += node.selfSize;
			entry.Count += counts.get( node.id ) ?? 0;
			sites.set( site, entry );
		}
		for ( const child of node.children ?? [] ) {
			walk( child );
		}
	};
	walk( profile.head );
	return [ ...sites.values() ].sort( ( a, b ) => b.Bytes - a.Bytes ).slice( 0, top );
}

/** The heap profiler's settings: every 512 bytes (a frame's small garbage shows), collected objects kept. */
const Sampling = { samplingInterval: 512, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true };

/**
 * The profile of the page's process: Electron's contentTracing for the collections, the page's debugger (its workers
 * as flattened sessions) for the heap. `contents` is the page's webContents.
 */
export class HostProfile {
	/**
	 * `sampling`: also where memory was allocated (DevTools' heap sampler: it slows the page down); `categories`: more
	 * of Chromium's trace (the last recording's events kept in Events).
	 */
	constructor( contents, tracing, sampling = true, categories = [] ) {
		this._sampling = sampling;
		this._categories = categories;
		this.Events = [];
		this._debugger = contents.debugger;
		this._tracing = tracing;
		this._sessions = new Map();
		this._recording = false;
		this._debugger.on( "message", ( _event, method, params ) => {
			if ( method === "Target.attachedToTarget" && params.targetInfo.type === "worker" ) {
				this._sessions.set( params.sessionId, EngineThread( params.targetInfo.url ) );
				// a worker's own workers (the SDF world's meshing pool) attach through it
				void this._debugger.sendCommand( "Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, params.sessionId ).catch( () => undefined );
				if ( this._recording && this._sampling ) {
					void this.Sample( params.sessionId );
				}
			}
			else if ( method === "Target.detachedFromTarget" ) {
				this._sessions.delete( params.sessionId );
			}
		} );
	}

	/** The page and the workers attached now, as [session, thread] (the page's session: none). */
	Threads() {
		return [ [ undefined, "Main" ], ...this._sessions ];
	}

	/** The page and its workers under the debugger (once). */
	async Attach() {
		if ( this._debugger.isAttached() ) {
			return;
		}
		this._debugger.attach( "1.3" );
		await this._debugger.sendCommand( "Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true } );
	}

	async Start() {
		await this.Attach();
		this._recording = true;
		await this._tracing.startRecording( { included_categories: [ ...GcCategories, ...this._categories ], excluded_categories: [ "*" ] } );
		if ( !this._sampling ) {
			return;
		}
		await this.Sample( undefined );
		for ( const session of this._sessions.keys() ) {
			await this.Sample( session );
		}
	}

	/** Stops both; `syncEpoch` is when the page made its sync call (epoch ms), `started` the recording's start. */
	async Stop( syncEpoch, started ) {
		this._recording = false;
		const collected = [];
		for ( const [ session, thread ] of this._sampling ? this.Threads() : [] ) {
			const result = await this._debugger.sendCommand( "HeapProfiler.stopSampling", {}, session ).catch( () => null );
			if ( result ) {
				collected.push( ...CollectedSites( result.profile, thread ) );
			}
		}
		const path = await this._tracing.stopRecording();
		const events = ParseTraceEvents( await readFile( path ) );
		await rm( path, { force: true } );
		this.Events = this._categories.length > 0 ? events : [];
		const sync = SyncPoint( events );
		// no sync call in the trace: its first event is taken for the recording's start
		const syncTs = sync ?? Math.min( ...events.filter( ( event ) => event.ts > 0 ).map( ( event ) => event.ts ) );
		return {
			Gc: GcEvents( events, syncTs, sync === null ? started : syncEpoch ),
			Collected: collected,
			...( sync !== null && syncEpoch > 0 ? { Clock: { TraceUs: sync, EpochMs: syncEpoch } } : {} ),
		};
	}

	/** obj gc: a full collection in the page and every worker. */
	async CollectGarbage() {
		await this.Attach();
		for ( const session of [ undefined, ...this._sessions.keys() ] ) {
			await this._debugger.sendCommand( "HeapProfiler.collectGarbage", {}, session ).catch( () => undefined );
		}
		return true;
	}

	async Sample( session ) {
		await this._debugger.sendCommand( "HeapProfiler.enable", {}, session ).catch( () => undefined );
		await this._debugger.sendCommand( "HeapProfiler.startSampling", Sampling, session ).catch( () => undefined );
	}
}
