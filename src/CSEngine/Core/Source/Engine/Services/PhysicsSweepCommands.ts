// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSPhysicsCommandWriter } from "../../Workers/Protocol/PhysicsCommandBuffer";
import type { FVec3, FVec3Tuple } from "../Math/Vec3";

/** Encode sphere sweeps in the physics worker's legacy basis without temporary vectors. */
export function WriteSphereSweep(
	writer: CSPhysicsCommandWriter, queryId: number, origin: FVec3, direction: FVec3,
	maxDistance: number, radius: number, layer: number, mask: number,
	legacy: boolean, excludeEntityId?: number,
): void {
	writer.SweepSphere(
		queryId, origin.X, legacy ? origin.Y : origin.Z,
		legacy ? origin.Z : origin.Y === 0 ? 0 : -origin.Y,
		direction.X, legacy ? direction.Y : direction.Z,
		legacy ? direction.Z : direction.Y === 0 ? 0 : -direction.Y,
		maxDistance, radius, layer, mask, excludeEntityId,
	);
}

export function WriteProjectileSweep(
	writer: CSPhysicsCommandWriter, queryId: number, entityId: number,
	position: FVec3, velocity: FVec3, dt: number, radius: number, layer: number, mask: number,
	legacy: boolean,
): void {
	writer.SweepProjectile(
		queryId, entityId,
		legacy ? position.ToTuple() : LegacyVector( position ),
		legacy ? velocity.ToTuple() : LegacyVector( velocity ),
		dt, radius, layer, mask,
	);
}

function LegacyVector( vector: FVec3 ): FVec3Tuple {
	return [vector.X, vector.Z, vector.Y === 0 ? 0 : -vector.Y];
}
