// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// What a thread spent its time on in its slow calls (the profiler's command line, --cpu): DevTools' sampling CPU
// profile of each thread, and of one function's calls (a frame's render) those that took long, by function, self time
// first. A call is found in the samples themselves - a run of samples under the function - so the profile's clock
// needs no matching with the trace's.

/** The function, script and line a profile node stands for. */
function Site( frame ) {
	const script = frame.url.split( /[?#]/u )[0].split( "/" ).at( -1 );
	const column = frame.columnNumber >= 0 ? `:${ frame.columnNumber + 1 }` : "";
	return `${ frame.functionName || "(anonymous)" } ${ script || "(native)" }:${ frame.lineNumber + 1 }${ column }`;
}

/**
 * The calls of `root` (a function's name) in a CPU profile that took at least `minMs`, and what they spent their
 * time on: self time by function, most first. A call is a run of samples under the same node of `root`; a sample
 * lasts until the next one.
 */
export function SlowCalls( profile, root, minMs, top = 25 ) {
	const parents = new Map();
	const nodes = new Map();
	for ( const node of profile.nodes ) {
		nodes.set( node.id, node );
		for ( const child of node.children ?? [] ) {
			parents.set( child, node.id );
		}
	}
	// a sample's call of root: the nearest node of root over it (or itself)
	const callOf = new Map();
	const CallOf = ( id ) => {
		if ( !callOf.has( id ) ) {
			const parent = parents.get( id );
			callOf.set( id, nodes.get( id ).callFrame.functionName === root ? id : parent === undefined ? null : CallOf( parent ) );
		}
		return callOf.get( id );
	};
	const calls = [];
	let current = null;
	const { samples, timeDeltas } = profile;
	for ( let i = 0; i < samples.length; i++ ) {
		const call = CallOf( samples[i] );
		const ms = ( timeDeltas[i + 1] ?? 0 ) / 1000;
		if ( call === null ) {
			current = null;
			continue;
		}
		if ( current?.Node !== call ) {
			current = { Node: call, Ms: 0, Samples: [] };
			calls.push( current );
		}
		current.Ms += ms;
		current.Samples.push( [ samples[i], ms ] );
	}
	const slow = calls.filter( ( call ) => call.Ms >= minMs );
	const self = new Map();
	for ( const call of slow ) {
		for ( const [ id, ms ] of call.Samples ) {
			const site = Site( nodes.get( id ).callFrame );
			self.set( site, ( self.get( site ) ?? 0 ) + ms );
		}
	}
	const total = slow.reduce( ( sum, call ) => sum + call.Ms, 0 );
	return {
		Calls: calls.length,
		Slow: slow.length,
		Ms: total,
		Longest: Math.max( 0, ...slow.map( ( call ) => call.Ms ) ),
		Sites: [ ...self ].map( ( [ site, ms ] ) => ( { Site: site, Ms: ms } ) ).sort( ( a, b ) => b.Ms - a.Ms ).slice( 0, top ),
	};
}

/**
 * DevTools' CPU sampling, every `intervalUs` (the sampler slows the page: 100 us about three times), on the page and
 * its workers (`threads`: [session, thread] pairs).
 */
export class CpuProfiles {
	constructor( debuggerLike, threads, intervalUs = 100 ) {
		this._debugger = debuggerLike;
		this._threads = threads;
		this._interval = intervalUs;
		this._started = [];
	}

	async Start() {
		this._started = this._threads();
		for ( const [ session ] of this._started ) {
			await this._debugger.sendCommand( "Profiler.enable", {}, session ).catch( () => undefined );
			await this._debugger.sendCommand( "Profiler.setSamplingInterval", { interval: this._interval }, session ).catch( () => undefined );
			await this._debugger.sendCommand( "Profiler.start", {}, session ).catch( () => undefined );
		}
	}

	/** Each thread's profile (a thread gone meanwhile has none). */
	async Stop() {
		const profiles = [];
		for ( const [ session, thread ] of this._started ) {
			const result = await this._debugger.sendCommand( "Profiler.stop", {}, session ).catch( () => null );
			if ( result ) {
				profiles.push( { Thread: thread, Profile: result.profile } );
			}
		}
		return profiles;
	}
}
