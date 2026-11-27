// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysShape } from "../Common/CommonEnums";
import type {
	FPhysicsShapeDescriptor,
} from "../Protocol/PhysicsGameLogicProtocol";
import type { IPhysicsBridgeExports } from "./PhysicsBridgeContract";

type FTuple3 = [number, number, number];

type IPhysicsShapeSource = Pick<IPhysicsBridgeExports,
	"AddBoxShape" | "AddSphereShape" | "AddCapsuleShape"
	| "AddCylinderShape" | "AddConvexHullShape" | "AddTriangleMeshShape">;

/** A bridge shape and the facts PhysicsWorld needs to place a body. */
export interface FPhysicsShapeRecord {
	id: number;
	/**
	 * Convex hulls only: CSPhysics re-centres the hull; this is that offset
	 * in the source points' local space.
	 */
	centroidOffset: FTuple3;
	capsule?: { radius: number; cylinderLength: number; };
	/** How far the shape reaches from its center. */
	reach: number;
}

/**
 * One bridge shape per distinct primitive. Hulls and triangle meshes stay
 * uncached, because each call is its own mesh. PhysicsWorld still places
 * the body.
 */
export class CSPhysicsShapeCache {
	private readonly _source: IPhysicsShapeSource;

	private readonly _entries = new Map<string, FPhysicsShapeRecord>();

	public constructor( source: IPhysicsShapeSource ) {
		this._source = source;
	}

	/** A new world: the bridge's old shape ids are gone. */
	public Clear(): void {
		this._entries.clear();
	}

	public Resolve(
		shape: FPhysicsShapeDescriptor,
		mass: number,
	): FPhysicsShapeRecord {
		const key = CSPhysicsShapeCache.KeyInternal( shape );

		if ( key !== null ) {
			const cached = this._entries.get( key );

			if ( cached ) {
				return cached;
			}
		}

		let entry: FPhysicsShapeRecord;

		switch ( shape.shape ) {
			case EPhysShape.Box:
				entry = {
					id: this._source.AddBoxShape( ...shape.size ),
					centroidOffset: [0, 0, 0],
					reach: Math.hypot( ...shape.size ) / 2,
				};
				break;
			case EPhysShape.Sphere:
				entry = {
					id: this._source.AddSphereShape( shape.radius ),
					centroidOffset: [0, 0, 0],
					reach: shape.radius,
				};
				break;
			case EPhysShape.Capsule:
				entry = {
					id: this._source.AddCapsuleShape(
						shape.radius,
						shape.cylinderLength,
					),
					centroidOffset: [0, 0, 0],
					reach: shape.radius + shape.cylinderLength / 2,
					capsule: {
						radius: shape.radius,
						cylinderLength: shape.cylinderLength,
					},
				};
				break;
			case EPhysShape.Cylinder:
				entry = {
					id: this._source.AddCylinderShape(
						shape.radius,
						shape.height,
					),
					centroidOffset: [0, 0, 0],
					reach: Math.hypot( shape.radius, shape.height / 2 ),
				};
				break;
			case EPhysShape.ConvexHull: {
				const result = this._source.AddConvexHullShape(
					shape.points,
					mass,
				);

				entry = {
					id: result[0]!,
					centroidOffset: [result[1]!, result[2]!, result[3]!],
					reach: HullReach(
						shape.points,
						result[1]!,
						result[2]!,
						result[3]!,
					),
				};
				break;
			}
			case EPhysShape.TriangleMesh:
				entry = {
					id: this._source.AddTriangleMeshShape(
						shape.vertices,
						...shape.scale,
					),
					centroidOffset: [0, 0, 0],
					reach: 0,
				};
				break;
		}
		if ( key !== null ) {
			this._entries.set( key, entry );
		}
		return entry;
	}

	/** Null for a hull or mesh: caching one would only keep its points. */
	private static KeyInternal( shape: FPhysicsShapeDescriptor ): string | null {
		switch ( shape.shape ) {
			case EPhysShape.Box:
				return `box:${ shape.size.join( "," ) }`;
			case EPhysShape.Sphere:
				return `sphere:${ shape.radius }`;
			case EPhysShape.Capsule:
				return `capsule:${ shape.radius }:${ shape.cylinderLength }`;
			case EPhysShape.Cylinder:
				return `cylinder:${ shape.radius }:${ shape.height }`;
			case EPhysShape.ConvexHull:
			case EPhysShape.TriangleMesh:
				return null;
		}
	}
}

/** How far a hull's points reach from its centroid. */
function HullReach(
	points: number[],
	cx: number,
	cy: number,
	cz: number,
): number {
	let reach = 0;

	for ( let i = 0; i + 2 < points.length; i += 3 ) {
		reach = Math.max(
			reach,
			Math.hypot(
				points[i]! - cx,
				points[i + 1]! - cy,
				points[i + 2]! - cz,
			),
		);
	}
	return reach;
}

/** @deprecated Use FPhysicsShapeRecord. */
export type { FPhysicsShapeRecord as PhysicsShapeRecord };

/** @deprecated Use CSPhysicsShapeCache. */
export { CSPhysicsShapeCache as PhysicsShapeCache };
