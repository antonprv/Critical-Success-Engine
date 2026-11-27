// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FMath } from "@cse/fastmath";
import {
	BODY_STRIDE,
	CHARACTER_STRIDE,
} from "../Protocol/TransformProtocol";
import { RotateBasis, RotateColliderPose } from "./PhysicsBasis";
import type { CSPhysicsRenderPoseStore } from "./PhysicsRenderPoseStore";
import { CSPhysicsStepSnapshots } from "./PhysicsStepSnapshots";

type FTuple3 = [number, number, number];

/** The body facts a snapshot row needs. PhysicsWorld still owns the body. */
export interface FPhysicsRowBody {
	entityId: number;
	centroidOffset: FTuple3;
	renderIndex: number;
}

/** Character facts a snapshot row needs. */
export interface FPhysicsRowCharacter {
	position: ArrayLike<number>;
	isOnFloor: boolean;
	floorNormal: ArrayLike<number>;
	groundEntityId: number;
	velocity: ArrayLike<number>;
}

/**
 * Body and character rows for one physics step. PhysicsWorld decides when
 * these rows are packed.
 */
export class CSPhysicsStepRows {
	public constructor(
		private readonly _snapshots: CSPhysicsStepSnapshots,
	) {
	}

	public PackBodies<
		TBody extends FPhysicsRowBody,
		TCharacter extends FPhysicsRowCharacter,
	>(
		flat: ArrayLike<number>,
		bodiesByBridgeId: ReadonlyMap<number, TBody>,
		characters: ReadonlyMap<number, TCharacter>,
		legacy: boolean,
		poses: CSPhysicsRenderPoseStore | null,
	): {
		bodies: Float64Array<ArrayBuffer>;
		bodyCount: number;
	} {
		const length = FMath.Floor( flat.length / BODY_STRIDE ) * BODY_STRIDE;
		const bodies = this._snapshots.TakeDoubles( length );
		let bodyCount = 0;

		for ( let i = 0; i + BODY_STRIDE - 1 < flat.length; i += BODY_STRIDE ) {
			const entry = bodiesByBridgeId.get( flat[i]! );

			if ( !entry ) {
				continue; // never forward a dangling id
			}
			const base = bodyCount * BODY_STRIDE;

			bodies[base] = entry.entityId;
			for ( let k = 1; k < BODY_STRIDE; k++ ) {
				bodies[base + k] = flat[i + k]!;
			}

			// Characters report their own authoritative position, not the
			// integrated pose.
			const character = characters.get( entry.entityId );

			if ( character ) {
				bodies.set( character.position, base + 1 );
			} else {
				CSPhysicsStepRows.EntityOriginInternal( entry, bodies, base );
			}
			if ( legacy ) {
				RotateColliderPose( bodies, base + 1, false );
				RotateBasis( bodies, base + 8, false );
				RotateBasis( bodies, base + 11, false );
			}
			if ( entry.renderIndex >= 0 ) {
				poses!.WritePose( entry.renderIndex, bodies, base + 1 );
			}
			bodyCount++;
		}
		return { bodies, bodyCount };
	}

	/**
	 * Undoes the hull centroid shift in place (at `base`: id, position,
	 * orientation), so the entity's origin stays where its source shape was.
	 */
	private static EntityOriginInternal(
		entry: FPhysicsRowBody,
		pose: Float64Array,
		base: number,
	): void {
		const [ ox, oy, oz ] = entry.centroidOffset;

		if ( ox === 0 && oy === 0 && oz === 0 ) {
			return;
		}
		const x = pose[base + 4]!;
		const y = pose[base + 5]!;
		const z = pose[base + 6]!;
		const w = pose[base + 7]!;
		// Offset rotated by the orientation:
		// v + 2w(q x v) + 2q x (q x v).
		const tx = 2 * ( y * oz - z * oy );
		const ty = 2 * ( z * ox - x * oz );
		const tz = 2 * ( x * oy - y * ox );
		const px = pose[base + 1]!;
		const py = pose[base + 2]!;
		const pz = pose[base + 3]!;

		pose[base + 1] = px - ( ox + w * tx + ( y * tz - z * ty ) );
		pose[base + 2] = py - ( oy + w * ty + ( z * tx - x * tz ) );
		pose[base + 3] = pz - ( oz + w * tz + ( x * ty - y * tx ) );
	}

	public PackCharacters<TCharacter extends FPhysicsRowCharacter>(
		characters: ReadonlyMap<number, TCharacter>,
		legacy: boolean,
	): {
		characters: Float64Array<ArrayBuffer>;
		characterCount: number;
	} {
		const rows = this._snapshots.TakeDoubles(
			characters.size * CHARACTER_STRIDE,
		);
		let characterCount = 0;

		for ( const [entityId, c] of characters ) {
			const base = characterCount * CHARACTER_STRIDE;

			rows[base] = entityId;
			rows[base + 1] = c.isOnFloor ? 1 : 0;
			rows.set( c.floorNormal, base + 2 );
			rows[base + 5] = c.groundEntityId;
			rows.set( c.velocity, base + 6 );
			if ( legacy ) {
				RotateBasis( rows, base + 2, false );
				RotateBasis( rows, base + 6, false );
			}
			characterCount++;
		}
		return { characters: rows, characterCount };
	}
}

/** @deprecated Use FPhysicsRowBody. */
export type { FPhysicsRowBody as PhysicsRowBody };

/** @deprecated Use FPhysicsRowCharacter. */
export type { FPhysicsRowCharacter as PhysicsRowCharacter };

/** @deprecated Use CSPhysicsStepRows. */
export { CSPhysicsStepRows as PhysicsStepRows };
