// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

export interface OverlapEventData {
	entityA: number;
	entityB: number;
	entered: boolean;
}

/** Reads complete overlap records from the physics snapshot. */
export function ReadPhysicsOverlaps( overlaps: Int32Array | null ): OverlapEventData[] {
	const events: OverlapEventData[] = [];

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
