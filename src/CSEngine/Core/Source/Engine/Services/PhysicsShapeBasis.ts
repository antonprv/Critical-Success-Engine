// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { PhysShape } from "../../Workers/Common/CommonEnums";
import type {
	PhysicsShapeDescriptor,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import {
	BlenderToLegacyExtents,
	BlenderToLegacyPoints,
} from "../Math/WorldBasis";

/** Native shapes to the version-1 wire; inputs are never modified. */
export function LegacyPhysicsShape(
	shape: PhysicsShapeDescriptor,
): PhysicsShapeDescriptor {
	switch ( shape.shape ) {
		case PhysShape.Box: return {
			...shape,
			size: BlenderToLegacyExtents( shape.size ),
		};
		case PhysShape.ConvexHull: return {
			...shape,
			points: BlenderToLegacyPoints( shape.points ),
		};
		case PhysShape.TriangleMesh: return { ...shape,
			vertices: BlenderToLegacyPoints( shape.vertices ),
			scale: BlenderToLegacyExtents( shape.scale ),
		};
		default: return { ...shape };
	}
}
