// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysShape } from "../../Workers/Common/CommonEnums";
import type {
	FPhysicsShapeDescriptor,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import {
	BlenderToLegacyExtents,
	BlenderToLegacyPoints,
	LegacyToBlenderExtents,
	LegacyToBlenderPoints,
} from "../Math/WorldBasis";

/** Native shapes to the version-1 wire; inputs are never modified. */
export function LegacyPhysicsShape(
	shape: FPhysicsShapeDescriptor,
): FPhysicsShapeDescriptor {
	switch ( shape.shape ) {
		case EPhysShape.Box: return {
			...shape,
			size: BlenderToLegacyExtents( shape.size ),
		};
		case EPhysShape.ConvexHull: return {
			...shape,
			points: BlenderToLegacyPoints( shape.points ),
		};
		case EPhysShape.TriangleMesh: return { ...shape,
			vertices: BlenderToLegacyPoints( shape.vertices ),
			scale: BlenderToLegacyExtents( shape.scale ),
		};
		default: return { ...shape };
	}
}

/**
 * Version-1 authored shapes to native Blender coordinates; inputs are never
 * modified.
 */
export function NativePhysicsShape(
	shape: FPhysicsShapeDescriptor,
): FPhysicsShapeDescriptor {
	switch ( shape.shape ) {
		case EPhysShape.Box: return {
			...shape,
			size: LegacyToBlenderExtents( shape.size ),
		};
		case EPhysShape.ConvexHull: return {
			...shape,
			points: LegacyToBlenderPoints( shape.points ),
		};
		case EPhysShape.TriangleMesh: return { ...shape,
			vertices: LegacyToBlenderPoints( shape.vertices ),
			scale: LegacyToBlenderExtents( shape.scale ),
		};
		default: return { ...shape };
	}
}
