// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** A sampled volume as it travels: what DenseSdfGrid holds. */
export interface SdfVolumeData {
	/**
	 * Per texel (x fastest): distance, material, second material, mix and layer
	 * (DenseGrid's TexelBytes).
	 */
	Data: Uint8Array;
	Resolution: Readonly<[ number, number, number ]>;
	Min: Readonly<[ number, number, number ]>;
	/** World size of a texel. */
	Spacing: number;
	/** World distance of a byte of 0 or 255. */
	Range: number;
	/**
	 * Data holds only the slices (z) from this one on - what an edit changed
	 * - instead of the whole volume. Default 0 with all of them.
	 */
	First?: number;
	/** Compact XYZ origin and extent; overrides First when present. */
	Region?: VolumeRegion;
}

/** Texel origin x/y/z followed by width/height/depth. */
export type VolumeRegion = Readonly<[
	number, number, number, number, number, number,
]>;

/**
 * Normalize the legacy slice layout and compact boxes, checking byte bounds.
 */
export function RegionOf( volume: SdfVolumeData ): VolumeRegion {
	const [ nx, ny ] = volume.Resolution;
	const region = volume.Region ?? [
		0, 0, volume.First ?? 0, nx, ny, volume.Data.length / ( nx * ny * 4 ),
	];

	for ( let axis = 0; axis < 3; axis++ ) {
		const start = region[axis]!;
		const count = region[axis + 3]!;

		if ( !Number.isInteger( start ) || !Number.isInteger( count )
			|| start < 0 || count <= 0
			|| start + count > volume.Resolution[axis]! ) {
			throw new Error( "The sampled volume region is outside its grid" );
		}
	}
	if ( volume.Data.length !== region[3]! * region[4]! * region[5]! * 4 ) {
		throw new Error(
			"The sampled volume region has the wrong byte length",
		);
	}
	return region as VolumeRegion;
}

/** Copy a compact region into an already allocated full grid. */
export function CopyVolumePart(
	target: Uint8Array,
	part: SdfVolumeData,
): void {
	const [ x, y, z, width, height, depth ] = RegionOf( part );
	const [ nx, ny ] = part.Resolution;

	if ( width === nx && height === ny ) {
		target.set( part.Data, z * nx * ny * 4 );
		return;
	}
	const row = width * 4;
	let from = 0;

	for ( let k = 0; k < depth; k++ ) {
		for ( let j = 0; j < height; j++ ) {
			const to = ( x + ( y + j ) * nx + ( z + k ) * nx * ny ) * 4;

			target.set( part.Data.subarray( from, from + row ), to );
			from += row;
		}
	}
}
