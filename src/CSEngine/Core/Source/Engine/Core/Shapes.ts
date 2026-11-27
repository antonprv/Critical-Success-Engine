// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import { EPhysShape, ERendMesh } from "../../Workers/Common/CommonEnums";
import type {
	FPhysicsShapeDescriptor,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import type {
	FMeshDescriptor,
} from "../../Workers/Protocol/RenderGameLogicProtocol";

type FTuple3 = [number, number, number];

/** Preserve volume for spheres and radial area for vertical primitives. */
export function RoundShapeScale( [x, y, z]: Readonly<FTuple3> ) {
	return { Sphere: Math.cbrt( x * y * z ), Radius: Math.sqrt( x * y ), Height: z };
}

export function ScaledCapsuleHeight( height: number, radius: number ): number {
	return Math.max( height, 2 * radius + 0.01 );
}

/**
 * Collision shape builders. Native values use Blender XYZ and local Z for
 * capsule/cylinder height. Scene property versions also preserve old authoring.
 */
export const Shapes = {
	/** Full extents (like Godot's BoxShape3D.Size). */
	Box: (
		xExtent: number,
		yExtent: number,
		zExtent: number,
	): FPhysicsShapeDescriptor => ( {
		shape: EPhysShape.Box,
		size: [xExtent, yExtent, zExtent],
	} ),

	Sphere: ( radius: number ): FPhysicsShapeDescriptor => ( {
		shape: EPhysShape.Sphere,
		radius,
	} ),

	/**
	 * `height` is the total height including both caps (Godot's
	 * CapsuleShape3D.Height); converted like GodotShapeConverter does.
	 */
	Capsule: ( radius: number, height: number ): FPhysicsShapeDescriptor => ( {
		shape: EPhysShape.Capsule,
		radius,
		cylinderLength: FMath.Max( 0.01, height - 2 * radius ),
	} ),

	Cylinder: ( radius: number, height: number ): FPhysicsShapeDescriptor => ( {
		shape: EPhysShape.Cylinder,
		radius,
		height,
	} ),

	/** Convex hull of a flat [x0,y0,z0,...] point cloud. */
	ConvexHull: ( points: number[] ): FPhysicsShapeDescriptor => ( {
		shape: EPhysShape.ConvexHull,
		points,
	} ),

	/** Static-only BVH triangle mesh from a flat triangle soup. */
	TriangleMesh: (
		vertices: number[],
		scale: FTuple3 = [1, 1, 1],
	): FPhysicsShapeDescriptor => ( {
		shape: EPhysShape.TriangleMesh,
		vertices,
		scale,
	} ),
};

/** Visual mesh builders in the same authored basis as their physics shapes. */
export const Meshes = {
	Box: (
		xExtent: number,
		yExtent: number,
		zExtent: number,
	): FMeshDescriptor => ( {
		shape: ERendMesh.Box,
		size: [xExtent, yExtent, zExtent],
	} ),
	Sphere: ( radius: number ): FMeshDescriptor => ( {
		shape: ERendMesh.Sphere,
		diameter: radius * 2,
	} ),
	Capsule: ( radius: number, height: number ): FMeshDescriptor => ( {
		shape: ERendMesh.Capsule,
		radius,
		height,
	} ),
	Cylinder: ( radius: number, height: number ): FMeshDescriptor => ( {
		shape: ERendMesh.Cylinder,
		diameter: radius * 2,
		height,
	} ),
	Triangles: (
		vertices: number[], lightmapUvs?: number[],
		lightmap?: Extract<FMeshDescriptor, { shape: ERendMesh.Triangles; }>["lightmap"],
	): FMeshDescriptor => ( {
		shape: ERendMesh.Triangles,
		vertices,
		...( lightmapUvs === undefined ? {} : { lightmapUvs } ),
		...( lightmap === undefined ? {} : { lightmap } ),
	} ),
};

/**
 * Visual counterpart in the input shape's coordinate basis, so a scene never
 * has to repeat numbers twice.
 */
export function MeshForShape( shape: FPhysicsShapeDescriptor ): FMeshDescriptor
	| null {
	switch ( shape.shape ) {
		case EPhysShape.Box: return Meshes.Box( ...shape.size );
		case EPhysShape.Sphere: return Meshes.Sphere( shape.radius );
		case EPhysShape.Capsule: return Meshes.Capsule(
			shape.radius,
			shape.cylinderLength + 2 * shape.radius,
		);
		case EPhysShape.Cylinder: return Meshes.Cylinder(
			shape.radius,
			shape.height,
		);
		case EPhysShape.ConvexHull: return Meshes.Triangles(
			ConvexHullTriangles( shape.points ),
		);
		case EPhysShape.TriangleMesh: return Meshes.Triangles(
			shape.vertices.map( ( v, i ) => v * shape.scale[i % 3]! ),
		);
	}
}

/**
 * Triangles for drawing a convex hull of a point cloud (brute force: O(n^4),
 * fine for the handful of points a test shape has). Faces are oriented outward;
 * coplanar points are fanned into extra triangles.
 */
function ConvexHullTriangles( points: number[] ): number[] {
	const count = FMath.Floor( points.length / 3 );
	const p = ( i: number ): FTuple3 => (
		[points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!]
	);

	let cx = 0,
		cy = 0,
		cz = 0;

	for ( let i = 0; i < count; i++ ) {
		const [x, y, z] = p( i );
		cx += x; cy += y; cz += z;
	}
	cx /= count; cy /= count; cz /= count;

	const out: number[] = [];

	for ( let i = 0; i < count; i++ ) {
		for ( let j = i + 1; j < count; j++ ) {
			for ( let k = j + 1; k < count; k++ ) {
				const a = p( i ),
					b = p( j ),
					c = p( k );
				const ux = b[0] - a[0],
					uy = b[1] - a[1],
					uz = b[2] - a[2];
				const vx = c[0] - a[0],
					vy = c[1] - a[1],
					vz = c[2] - a[2];
				let nx = uy * vz - uz * vy,
					ny = uz * vx - ux * vz,
					nz = ux * vy - uy * vx;
				const length = FMath.Length3( nx, ny, nz );

				if ( length < 1e-9 ) {
					continue;
				}
				nx /= length; ny /= length; nz /= length;
				const d = nx * a[0] + ny * a[1] + nz * a[2];

				let positive = 0,
					negative = 0;

				for ( let m = 0; m < count; m++ ) {
					const side = nx * points[m * 3]!
						+ ny * points[m * 3 + 1]!
						+ nz * points[m * 3 + 2]!
						- d;

					if ( side > 1e-6 ) {
						positive++;
					}
					else if ( side < -1e-6 ) {
						negative++;
					}
				}
				if ( positive > 0 && negative > 0 ) {
					continue;
				} // not a supporting plane

				// Outward-facing winding (counter-clockwise seen from outside,
				// right-handed).
				const outward = nx * ( a[0] - cx )
					+ ny * ( a[1] - cy )
					+ nz * ( a[2] - cz ) >= 0;
				const [first, second] = outward ? [b, c] : [c, b];
				out.push( ...a, ...first, ...second );
			}
		}
	}
	return out;
}
