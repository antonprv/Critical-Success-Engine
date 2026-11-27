// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export interface FOverlapEventData {
	entityA: number;
	entityB: number;
	entered: boolean;
}

/** Reads complete overlap records from the physics snapshot. */
export function ReadPhysicsOverlaps( overlaps: Int32Array | null ): FOverlapEventData[] {
	const events: FOverlapEventData[] = [];

	if ( !overlaps ) {
		return events;
	}
	for ( let i = 0; i + 2 < overlaps.length; i += 3 ) {
		events.push( {
			entityA: overlaps[i]!,
			entityB: overlaps[i + 1]!,
			entered: overlaps[i + 2] === 1,
		} );
	}
	return events;
}

/** @deprecated Use FOverlapEventData. */
export type { FOverlapEventData as OverlapEventData };
