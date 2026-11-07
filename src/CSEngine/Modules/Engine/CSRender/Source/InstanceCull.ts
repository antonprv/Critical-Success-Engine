// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

/** Six frustum planes, each `nx, ny, nz, d`, 24 floats. */
export const FrustumFloats = 24;

/**
 * Writes the six clip planes of a column-major view-projection matrix.
 * `planes` is the same array every frame.
 */
export function ExtractPlanes(
	clip: ArrayLike<number>,
	planes: Float32Array,
): void {
	const m = clip;

	Plane( planes, 0, m[3]! + m[0]!, m[7]! + m[4]!,
		m[11]! + m[8]!, m[15]! + m[12]! );
	Plane( planes, 1, m[3]! - m[0]!, m[7]! - m[4]!,
		m[11]! - m[8]!, m[15]! - m[12]! );
	Plane( planes, 2, m[3]! + m[1]!, m[7]! + m[5]!,
		m[11]! + m[9]!, m[15]! + m[13]! );
	Plane( planes, 3, m[3]! - m[1]!, m[7]! - m[5]!,
		m[11]! - m[9]!, m[15]! - m[13]! );
	Plane( planes, 4, m[3]! + m[2]!, m[7]! + m[6]!,
		m[11]! + m[10]!, m[15]! + m[14]! );
	Plane( planes, 5, m[3]! - m[2]!, m[7]! - m[6]!,
		m[11]! - m[10]!, m[15]! - m[14]! );
}

/**
 * The sphere is completely outside the frustum. A sphere that touches a
 * plane stays inside.
 */
export function Outside(
	planes: ArrayLike<number>,
	x: number,
	y: number,
	z: number,
	radius: number,
): boolean {
	for ( let i = 0; i < FrustumFloats; i += 4 ) {
		const distance = planes[i]! * x
			+ planes[i + 1]! * y
			+ planes[i + 2]! * z
			+ planes[i + 3]!;

		if ( distance < -radius ) {
			return true;
		}
	}
	return false;
}

function Plane(
	planes: Float32Array,
	index: number,
	x: number,
	y: number,
	z: number,
	w: number,
): void {
	const length = Math.hypot( x, y, z ) || 1;
	const at = index * 4;

	planes[at] = x / length;
	planes[at + 1] = y / length;
	planes[at + 2] = z / length;
	planes[at + 3] = w / length;
}
