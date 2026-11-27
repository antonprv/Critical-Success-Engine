// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { FQuatTuple } from "./Quat";
import type { FVec3Tuple } from "./Vec3";

/**
 * Write a packed Blender pose to a legacy consumer. Supports in-place
 * conversion.
 */
export function WriteLegacyPose(
	source: ArrayLike<number>, from: number, target: Float64Array | number[],
	to: number,
): void {
	WritePoseInBasis( source, from, target, to, false );
}

/**
 * Write a packed legacy pose to the Blender basis. Supports in-place
 * conversion.
 */
export function WriteBlenderPose(
	source: ArrayLike<number>, from: number, target: Float64Array | number[],
	to: number,
): void {
	WritePoseInBasis( source, from, target, to, true );
}

function WritePoseInBasis(
	source: ArrayLike<number>, from: number, target: Float64Array | number[],
	to: number,
	toBlender: boolean,
): void {
	const x = source[from]!;
	const y = source[from + 1]!;
	const z = source[from + 2]!;
	const qx = source[from + 3]!;
	const qy = source[from + 4]!;
	const qz = source[from + 5]!;
	const qw = source[from + 6]!;
	target[to] = x;
	target[to + 1] = toBlender && z !== 0 ? -z : z;
	target[to + 2] = !toBlender && y !== 0 ? -y : y;
	target[to + 3] = qx;
	target[to + 4] = toBlender && qz !== 0 ? -qz : qz;
	target[to + 5] = !toBlender && qy !== 0 ? -qy : qy;
	target[to + 6] = qw;
}

/**
 * Import a vector from Blender world axes (+X right, +Y forward, +Z up)
 * into the existing right-handed runtime (+X right, -Z forward, +Y up).
 * The basis change is a rotation of -90 degrees about X.
 */
export function BlenderToLegacyVector(
	[x, y, z]: Readonly<FVec3Tuple>,
): FVec3Tuple {
	return [x, z, y === 0 ? 0 : -y];
}

/**
 * Express a Blender-space rotation in the legacy world basis by conjugation.
 */
export function BlenderToLegacyRotation(
	[x, y, z, w]: Readonly<FQuatTuple>,
): FQuatTuple {
	// Under conjugation by a unit quaternion, the vector part rotates and w
	// stays fixed.
	return [...BlenderToLegacyVector( [x, y, z] ), w];
}

/** Express a runtime vector in the Blender authoring basis. */
export function LegacyToBlenderVector(
	[x, y, z]: Readonly<FVec3Tuple>,
): FVec3Tuple {
	return [x, z === 0 ? 0 : -z, y];
}

/** Express a runtime rotation in the Blender authoring basis. */
export function LegacyToBlenderRotation(
	[x, y, z, w]: Readonly<FQuatTuple>,
): FQuatTuple {
	return [...LegacyToBlenderVector( [x, y, z] ), w];
}

/** Extents and per-axis scales reorder without changing signs. */
export function BlenderToLegacyExtents(
	[x, y, z]: Readonly<FVec3Tuple>,
): FVec3Tuple {
	return [x, z, y];
}

/** Rotate packed XYZ coordinates without changing triangle winding. */
export function BlenderToLegacyPoints( points: readonly number[] ): number[] {
	if ( points.length % 3 !== 0 ) {
		throw new Error( "Expected packed XYZ coordinates." );
	}
	const converted = new Array<number>( points.length );

	for ( let offset = 0; offset < points.length; offset += 3 ) {
		const [x, y, z] = BlenderToLegacyVector(
			[points[offset]!, points[offset + 1]!, points[offset + 2]!],
		);
		converted[offset] = x;
		converted[offset + 1] = y;
		converted[offset + 2] = z;
	}
	return converted;
}


/** Extents and scales from version 1 to Blender, without sign changes. */
export function LegacyToBlenderExtents(
	values: Readonly<FVec3Tuple>,
): FVec3Tuple {
	return BlenderToLegacyExtents( values );
}

/** Rotate version-1 packed XYZ coordinates to Blender, preserving winding. */
export function LegacyToBlenderPoints( points: readonly number[] ): number[] {
	if ( points.length % 3 !== 0 ) {
		throw new Error( "Expected packed XYZ coordinates." );
	}
	const converted = new Array<number>( points.length );

	for ( let offset = 0; offset < points.length; offset += 3 ) {
		const [x, y, z] = LegacyToBlenderVector(
			[points[offset]!, points[offset + 1]!, points[offset + 2]!],
		);
		converted[offset] = x;
		converted[offset + 1] = y;
		converted[offset + 2] = z;
	}
	return converted;
}
