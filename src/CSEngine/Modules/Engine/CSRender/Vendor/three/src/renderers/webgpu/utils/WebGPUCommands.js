// Synchronous command submission scopes. A scope must end before returning to
// the event loop: canvas textures and upload data are not retained across turns.
const _batches = new WeakMap();
const _single = [ null ];
const MaxPending = 64;

/** Begin an explicitly enabled, synchronous submission scope. */
export function beginBatch( device ) {

	let state = _batches.get( device );
	if ( state === undefined ) {

		state = {
			commands: [],
			stats: { Commands: 0, Submissions: 0, MaxPending: 0, SubmitMs: 0, Pending: 0, Depth: 0 }
		};
		_batches.set( device, state );

	}
	state.stats.Depth ++;

}

/** The stable per-device diagnostics, or null before its first batch. */
export function batchStats( device ) {

	return _batches.get( device )?.stats ?? null;

}

/**
 * Submit all older commands before an upload, map, destroy, completion fence,
 * or other queue/lifetime boundary. Empty barriers do not call queue.submit.
 */
export function flush( device ) {

	const state = _batches.get( device );
	if ( state === undefined || state.commands.length === 0 ) return;

	const begin = performance.now();
	try {

		device.queue.submit( state.commands );
		state.stats.Submissions ++;

	} catch ( error ) {

		// A submission is not replayable. End the scope and release all refs,
		// even if the caller catches the error and continues using the device.
		state.stats.Depth = 0;
		throw error;

	} finally {

		state.stats.SubmitMs += performance.now() - begin;
		state.commands.length = 0;
		state.stats.Pending = 0;

	}

}

/** End a nested scope; only its outermost boundary flushes the frame. */
export function endBatch( device ) {

	const state = _batches.get( device );
	if ( state === undefined || state.stats.Depth === 0 ) return;

	state.stats.Depth --;
	if ( state.stats.Depth === 0 ) flush( device );

}

/** Queue a command in a scope, or preserve immediate submission by default. */
export function submit( device, command ) {

	const state = _batches.get( device );
	if ( state !== undefined && state.stats.Depth > 0 ) {

		if ( state.commands.length === MaxPending ) flush( device );
		state.commands.push( command );
		const stats = state.stats;
		stats.Commands ++;
		stats.Pending = state.commands.length;
		stats.MaxPending = Math.max( stats.MaxPending, stats.Pending );
		return;

	}

	_single[ 0 ] = command;
	try {

		device.queue.submit( _single );

	} finally {

		_single[ 0 ] = null;

	}

}
