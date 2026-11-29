type FSectorPoint = readonly [number, number, number];

export interface FSectorBounds {
	readonly min: FSectorPoint;
	readonly max: FSectorPoint;
}

function IsPoint( value: unknown ): value is FSectorPoint {
	return Array.isArray( value ) && value.length === 3
		&& value.every( n => typeof n === "number" && Number.isFinite( n ) );
}

export function ReadSectorBounds(
	value: unknown, known: Pick<ReadonlyMap<string, unknown>, "has">,
): ReadonlyMap<string, FSectorBounds> {
	if ( typeof value !== "object" || value === null || Array.isArray( value ) ) {
		throw new TypeError( "Expected bounds indexed by sector ID" );
	}
	const entries = new Map<string, FSectorBounds>();
	for ( const [id, bounds] of Object.entries( value ) ) {
		const { min, max } = bounds ?? {};
		if ( !known.has( id ) || !IsPoint( min ) || !IsPoint( max )
			|| min.some( ( coordinate, axis ) => coordinate >= max[axis]! ) ) {
			throw new TypeError( `Invalid bounds for map sector "${ id }"` );
		}
		entries.set( id, { min, max } );
	}
	return entries;
}

/** Returns a sector only when the position is strictly inside exactly one box. */
export function FindViewSector(
	position: FSectorPoint, bounds?: ReadonlyMap<string, FSectorBounds>,
): string | undefined {
	let match: string | undefined;
	for ( const [id, { min, max }] of bounds ?? [] ) {
		if ( position.every( ( n, axis ) => n >= min[axis]! && n <= max[axis]! ) ) {
			if ( match !== undefined || position.some(
				( n, axis ) => n === min[axis] || n === max[axis],
			) ) {
				return undefined;
			}
			match = id;
		}
	}
	return match;
}

/** @deprecated Use FSectorBounds. */
export type { FSectorBounds as SectorBounds };
