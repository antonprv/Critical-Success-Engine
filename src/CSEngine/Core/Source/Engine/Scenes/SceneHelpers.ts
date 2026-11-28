// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ECollisionLayer } from "../Core/CollisionLayer";
import { Comp, Ent, type FEntityManifest } from "../Core/EntityManifest";
import { MeshForShape, Shapes } from "../Core/Shapes";
import { MeshRenderer } from "../Components/MeshRenderer";
import { RigidBody, StaticBody } from "../Components/Physics/PhysicsBodies";
import { LegacyToBlenderPoints } from "../Math/WorldBasis";
import { FQuat } from "../Math/Quat";
import { FVec3, type FVec3Tuple } from "../Math/Vec3";
import type {
	FPhysicsShapeDescriptor,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";

/**
 * Static box: visual and collider share the same size, so a level never repeats
 * a number.
 */
export function StaticBox(
	name: string, size: FVec3Tuple, position: FVec3Tuple, color: FVec3Tuple,
	options: { rotationX?: number; rotationY?: number; rotation?: [number, number, number, number]; } = {},
): FEntityManifest {
	const shape = Shapes.Box( ...size );

	return Ent( name, [
		Comp( MeshRenderer, { Mesh: MeshForShape( shape ), Color: color } ),
		Comp( StaticBody, { Shape: shape, Layer: ECollisionLayer.World } ),
	], { position, ...( options.rotation ? { rotation: options.rotation } : Rotation( options ) ) } );
}

export function DynamicBox(
	name: string,
	size: FVec3Tuple,
	position: FVec3Tuple,
	color: FVec3Tuple,
	mass = 1,
): FEntityManifest {
	const shape = Shapes.Box( ...size );

	return Ent( name, [
		Comp( MeshRenderer, { Mesh: MeshForShape( shape ), Color: color } ),
		Comp(
			RigidBody,
			{ Shape: shape, Mass: mass, Layer: ECollisionLayer.Prop },
		),
	], { position } );
}

export function DynamicShape(
	name: string, shape: FPhysicsShapeDescriptor, position: FVec3Tuple,
	color: FVec3Tuple, mass = 1,
): FEntityManifest {
	return Ent( name, [
		Comp( MeshRenderer, { Mesh: MeshForShape( shape ), Color: color } ),
		Comp(
			RigidBody,
			{ Shape: shape, Mass: mass, Layer: ECollisionLayer.Prop },
		),
	], { position } );
}

function Rotation( options: { rotationX?: number; rotationY?: number; } ): {
	rotation?: [number, number, number, number];
} {
	if ( options.rotationX === undefined && options.rotationY === undefined ) {
		return {};
	}
	const x = FQuat.FromAxisAngle( FVec3.Right(), options.rotationX ?? 0 );
	const y = FQuat.FromAxisAngle( FVec3.LegacyUp(), options.rotationY ?? 0 );

	return { rotation: y.Mul( x ).ToTuple() };
}

/**
 * Flat triangle soup of a wedge (a ramp-shaped prism): 4 wide (x), 4 deep (z),
 * 1.5 tall at the z=0 edge, 0 at z=4. Faces point outward.
 */
export function WedgeTriangles( coordinateVersion: 1 | 2 = 1 ): number[] {
	const A: FVec3Tuple = [0, 0, 0],
		B: FVec3Tuple = [4, 0, 0],
		C: FVec3Tuple = [4, 0, 4],
		D: FVec3Tuple = [0, 0, 4];
	const E: FVec3Tuple = [0, 1.5, 0],
		F: FVec3Tuple = [4, 1.5, 0];
	const faces: [FVec3Tuple, FVec3Tuple, FVec3Tuple][] = [
		[A, B, C], [A, C, D],     // bottom
		[A, F, B], [A, E, F],     // back wall (z = 0)
		[D, C, F], [D, F, E],     // sloped top
		[A, D, E],                // left side
		[B, F, C],                // right side
	];

	// Every face above is listed counter-clockwise seen from outside
	// (Tests/Game.test.ts checks it), which is what both the renderer's
	// back-face culling and the physics mesh expect.
	const vertices = faces.flatMap( ( face ) => face.flat() );

	return coordinateVersion === 2 ? LegacyToBlenderPoints( vertices ) : vertices;
}
