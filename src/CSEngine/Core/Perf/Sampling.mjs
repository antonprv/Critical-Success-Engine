// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** The default per-channel capacity of the engine's PerfSamples. */
export const SampleCapacity = 16384;

export const SampleIntervalMs = 50;

/** @typedef {Record<string, number[]>} Channels */
/** @typedef {Record<string, Channels>} Threads */

/** @param {Channels} samples */
export function AssertSamples( samples ) {
	for ( const [name, values] of Object.entries( samples ) ) {
		if ( values.length >= SampleCapacity ) {
			throw new Error( `Perf sample ring saturated: ${ name }; shorten the sampling interval` );
		}
	}
}

/** @param {Channels} target @param {Channels} samples */
export function MergeSamples( target, samples ) {
	AssertSamples( samples );
	for ( const [name, values] of Object.entries( samples ) ) {
		const kept = target[name] ?? ( target[name] = [] );
		for ( const value of values ) {
			kept.push( value );
		}
	}
}

/**
 * Drain bounded worker rings throughout a window, keeping its early frames too.
 * @param {number} milliseconds
 * @param {() => Promise<Threads>} read
 * @param {(milliseconds: number) => Promise<unknown>} wait
 * @param {() => number} now
 * @returns {Promise<Threads>}
 */
export async function CollectSamples(
	milliseconds, read, wait, now = () => performance.now(),
) {
	if ( !Number.isFinite( milliseconds ) || milliseconds < 0 ) {
		throw new RangeError( "Sample duration must be finite and nonnegative" );
	}
	/** @type {Threads} */
	const kept = {};
	const until = now() + milliseconds;
	let left = milliseconds;

	while ( left > 0 ) {
		await wait( Math.min( SampleIntervalMs, left ) );
		const samples = await read();
		for ( const [thread, channels] of Object.entries( samples ) ) {
			const target = kept[thread] ?? ( kept[thread] = {} );
			MergeSamples( target, channels );
		}
		left = until - now();
	}
	return kept;
}
