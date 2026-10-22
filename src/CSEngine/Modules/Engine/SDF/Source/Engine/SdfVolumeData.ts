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
}
