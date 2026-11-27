// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysOpType, EPhysQueryType } from "../Common/CommonEnums";
import type { FFlatTransform } from "../Protocol/TransformProtocol";

/** Rotate one vector in place. A world-basis swap is a quarter turn about X. */
export function RotateBasis(
	data: Float64Array | FFlatTransform,
	at: number,
	toBlender: boolean,
): void {
	const y = data[at + 1]!;
	const z = data[at + 2]!;

	data[at + 1] = toBlender && z !== 0 ? -z : z;
	data[at + 2] = !toBlender && y !== 0 ? -y : y;
}

/**
 * Keep the collider's local frame and rotate its pose into the destination
 * world.
 */
export function RotateColliderPose(
	data: Float64Array | FFlatTransform,
	at: number,
	toBlender: boolean,
): void {
	RotateBasis( data, at, toBlender );
	const sin = toBlender ? Math.SQRT1_2 : -Math.SQRT1_2;
	const cos = Math.SQRT1_2;
	const x = data[at + 3]!;
	const y = data[at + 4]!;
	const z = data[at + 5]!;
	const w = data[at + 6]!;

	data[at + 3] = cos * x + sin * w;
	data[at + 4] = cos * y - sin * z;
	data[at + 5] = cos * z + sin * y;
	data[at + 6] = cos * w - sin * x;
}

/** Legacy Y-up command fields become the solver's Z-up basis, in place. */
export function RotateLegacyCommand(
	operation: EPhysOpType,
	data: Float64Array,
	at: number,
): void {
	switch ( operation ) {
		case EPhysOpType.SetPose:
		case EPhysOpType.SetKinematicTarget:
			RotateColliderPose( data, at + 1, true );
			break;
		case EPhysOpType.ApplyImpulse:
			RotateBasis( data, at + 4, true );
			RotateBasis( data, at + 1, true );
			break;
		case EPhysOpType.SetLinearVelocity:
		case EPhysOpType.SetAngularVelocity:
		case EPhysOpType.MoveCharacter:
			RotateBasis( data, at + 1, true );
			break;
		case EPhysOpType.CharacterIntent:
			RotateBasis( data, at + 1, true );
			RotateBasis( data, at + 8, true );
			break;
		case EPhysOpType.Query: {
			const type = data[at + 1];

			if ( type === EPhysQueryType.AwakeState ) {
				break;
			}
			const origin = at + (
				type === EPhysQueryType.SweepProjectile ? 3 : 2
			);

			RotateBasis( data, origin, true );
			RotateBasis( data, origin + 3, true );
			break;
		}
	}
}
