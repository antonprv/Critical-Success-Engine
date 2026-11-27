// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/**
 * A frame within the 600 fps budget is never a hitch, however fast the others
 * are (as the perf stand).
 */
export const HitchFloorMs = 1000 / 600;

/** What a run of frames says (the perf stand's measures: Perf/Metrics.mjs). */
export interface FFrameSummary {
	Frames: number;
	DurationMs: number;
	AverageFps: number;
	AverageMs: number;
	/** The worst 1 % of frames, averaged, as frames per second. */
	Low1Fps: number;
	Low01Fps: number;
	/**
	 * The shortest frame among the worst 1 % (0.1 %): a frame this long or
	 * longer is one of them.
	 */
	Low1Ms: number;
	Low01Ms: number;
	LongestMs: number;
	/** Frames longer than twice the median and over the 600 fps budget. */
	Hitches: number;
	HitchMs: number;
}

/** The frames that count among the worst `fraction`: at least one. */
function WorstCount( frames: number, fraction: number ): number {
	return Math.max( 1, Math.round( frames * fraction ) );
}

export function SummarizeFrames( intervals: ArrayLike<number> ): FFrameSummary {
	const sorted = Float64Array.from( intervals ).sort()
		.reverse();
	const frames = sorted.length;

	if ( frames === 0 ) {
		return {
			Frames: 0, DurationMs: 0, AverageFps: 0, AverageMs: 0,
			Low1Fps: 0, Low01Fps: 0, Low1Ms: 0, Low01Ms: 0,
			LongestMs: 0, Hitches: 0, HitchMs: HitchFloorMs,
		};
	}
	let total = 0;

	for ( const interval of sorted ) {
		total += interval;
	}
	const low = ( fraction: number ) => {
		const count = WorstCount( frames, fraction );
		let sum = 0;

		for ( let i = 0; i < count; i++ ) {
			sum += sorted[i]!;
		}
		return { Fps: 1000 / ( sum / count ), Ms: sorted[count - 1]! };
	};
	const median = sorted[Math.floor( ( frames - 1 ) / 2 )]!;
	const hitchMs = Math.max( 2 * median, HitchFloorMs );
	let hitches = 0;

	while ( hitches < frames && sorted[hitches]! > hitchMs ) {
		hitches++;
	}
	const low1 = low( 0.01 );
	const low01 = low( 0.001 );

	return {
		Frames: frames,
		DurationMs: total,
		AverageFps: 1000 * frames / total,
		AverageMs: total / frames,
		Low1Fps: low1.Fps,
		Low01Fps: low01.Fps,
		Low1Ms: low1.Ms,
		Low01Ms: low01.Ms,
		LongestMs: sorted[0]!,
		Hitches: hitches,
		HitchMs: hitchMs,
	};
}

/**
 * One band of an FPS chart: frames between two rates and the share of the time
 * spent in them.
 */
export interface FFpsBucket {
	FromFps: number;
	/** Infinity for the last. */
	ToFps: number;
	Frames: number;
	TimePercent: number;
}

/** Unreal's FPS chart: how much of the time ran at each band of frame rates. */
export function FpsBuckets(
	intervals: ArrayLike<number>,
	edges: readonly number[] = [0, 30, 60, 120, 144, 240, 360, 600, 1000],
): FFpsBucket[] {
	const buckets = edges.map( ( from, i ) => ( {
		FromFps: from,
		ToFps: edges[i + 1] ?? Infinity,
		Frames: 0,
		TimePercent: 0,
	} ) );
	let total = 0;

	for ( let i = 0; i < intervals.length; i++ ) {
		const ms = intervals[i]!;
		const fps = 1000 / ms;
		let band = buckets.length - 1;

		while ( band > 0 && fps < buckets[band]!.FromFps ) {
			band--;
		}
		const bucket = buckets[band]!;

		bucket.Frames++;
		bucket.TimePercent += ms;
		total += ms;
	}
	for ( const bucket of buckets ) {
		bucket.TimePercent = total > 0 ? 100 * bucket.TimePercent / total : 0;
	}
	return buckets;
}

/** @deprecated Use FFrameSummary. */
export type { FFrameSummary as FrameSummary };

/** @deprecated Use FFpsBucket. */
export type { FFpsBucket as FpsBucket };
