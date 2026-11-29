// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** A sampled volume as it travels: what CSDenseSdfGrid holds. */
export interface FSdfVolumeData {
	/** Untagged volumes use the legacy Y-up grid. */
	Basis?: "blender";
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
	Region?: FSdfVolumeRegion;
}

/** Texel origin x/y/z followed by width/height/depth. */
export type FSdfVolumeRegion = Readonly<[
	number, number, number, number, number, number,
]>;

/**
 * Rotate the grid and any compact update together, preserving texel centres.
 */
export function ReorientVolume(
	volume: FSdfVolumeData, basis: "blender" | "legacy",
): FSdfVolumeData {
	const toBlender = basis === "blender";

	if ( toBlender === ( volume.Basis === "blender" ) ) {
		return volume;
	}
	const [ nx, ny, nz ] = volume.Resolution;
	const [ minX, minY, minZ ] = volume.Min;
	const [ x, y, z, width, height, depth ] = RegionOf( volume );
	const { Spacing, Range } = volume;
	const rowBytes = width * 4;
	const data = new Uint8Array( volume.Data.length );

	for ( let k = 0; k < depth; k++ ) {
		for ( let j = 0; j < height; j++ ) {
			const from = ( k * height + j ) * rowBytes;
			const row = toBlender ? j * depth + depth - 1 - k
				: ( height - 1 - j ) * depth + k;
			data.set(
				volume.Data.subarray( from, from + rowBytes ),
				row * rowBytes,
			);
		}
	}
	return {
		...( toBlender ? { Basis: "blender" as const } : {} ),
		Data: data,
		Resolution: [nx, nz, ny],
		Min: toBlender ? [minX, -( minZ + nz * Spacing ), minY]
			: [minX, minZ, -( minY + ny * Spacing )],
		Spacing, Range,
		Region: toBlender ? [x, nz - z - depth, y, width, depth, height]
			: [x, z, ny - y - height, width, depth, height],
	};
}

/**
 * Normalize the legacy slice layout and compact boxes, checking byte bounds.
 */
export function RegionOf( volume: FSdfVolumeData ): FSdfVolumeRegion {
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
	return region as FSdfVolumeRegion;
}

/** Copy a compact region into an already allocated full grid. */
export function CopyVolumePart(
	target: Uint8Array,
	part: FSdfVolumeData,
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

/** @deprecated Use FSdfVolumeData. */
export type SdfVolumeData = FSdfVolumeData;

/** @deprecated Use FSdfVolumeRegion. */
export type VolumeRegion = FSdfVolumeRegion;
