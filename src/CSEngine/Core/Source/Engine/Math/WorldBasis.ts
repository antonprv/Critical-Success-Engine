// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { QuatTuple } from "./Quat";
import type { Vec3Tuple } from "./Vec3";

/**
 * Import a vector from Blender world axes (+X right, +Y forward, +Z up)
 * into the existing right-handed runtime (+X right, -Z forward, +Y up).
 * The basis change is a rotation of -90 degrees about X.
 */
export function BlenderToLegacyVector( [x, y, z]: Readonly<Vec3Tuple> ): Vec3Tuple {
	return [x, z, y === 0 ? 0 : -y];
}

/** Express a Blender-space rotation in the legacy world basis by conjugation. */
export function BlenderToLegacyRotation( [x, y, z, w]: Readonly<QuatTuple> ): QuatTuple {
	// Under conjugation by a unit quaternion, the vector part rotates and w stays fixed.
	return [...BlenderToLegacyVector( [x, y, z] ), w];
}
