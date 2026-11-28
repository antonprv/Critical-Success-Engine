// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import type { CSPhysicsCommandWriter } from "../../Workers/Protocol/PhysicsCommandBuffer";
import type { FCharacterMoveOptionsDescriptor } from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import type { FVec3 } from "../Math/Vec3";

/** Encodes character movement for the physics worker's legacy basis. */
export class CSPhysicsCharacterCommands {
	private readonly _intentVelocity = new Float64Array( 3 );

	public constructor( private readonly _writer: CSPhysicsCommandWriter ) {
	}

	public Move(
		entityId: number, velocity: FVec3, layer: number, mask: number,
		legacy: boolean, options?: FCharacterMoveOptionsDescriptor,
	): void {
		this._writer.MoveCharacter(
			entityId, velocity.X, legacy ? velocity.Y : velocity.Z,
			legacy ? velocity.Z : velocity.Y === 0 ? 0 : -velocity.Y,
			layer, mask, options,
		);
	}

	public Intent(
		entityId: number, wish: FVec3, jump: boolean, noclip: boolean,
		noclipSpeed: number, velocity?: FVec3,
	): void {
		const v = this._intentVelocity;

		if ( velocity ) {
			v[0] = velocity.X;
			v[1] = velocity.Z;
			v[2] = velocity.Y === 0 ? 0 : -velocity.Y;
		}
		this._writer.CharacterIntent(
			entityId, wish.X, wish.Z, wish.Y === 0 ? 0 : -wish.Y,
			jump, noclip, noclipSpeed, velocity ? v : null,
		);
	}
}

/** @deprecated Use CSPhysicsCharacterCommands. */
export { CSPhysicsCharacterCommands as PhysicsCharacterCommands };
