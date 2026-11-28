// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { FVec3 } from "../../Math/Vec3";
import type { IMovementTrait, FMovementContext } from "./MovementTypes";

/**
 * Port of the physics MovementMotor: owns the velocity vector and runs the
 * trait list over it once per physics step. Trait order stays every
 * PreProcess, then every Process, then every PostProcess.
 */
export class CSMovementMotor {
	public readonly Velocity = new FVec3();

	private _traits: IMovementTrait[];

	public constructor( traits: IMovementTrait[] ) {
		this._traits = traits;
	}

	public SetTraits( traits: IMovementTrait[] ): void {
		this._traits = traits;
	}

	public Simulate( delta: number, ctx: FMovementContext ): void {
		ctx.Delta = delta;

		for ( const trait of this._traits ) {
			trait.PreProcess( ctx );
		}
		for ( const trait of this._traits ) {
			trait.Process( ctx, this.Velocity, delta );
		}
		for ( const trait of this._traits ) {
			trait.PostProcess( ctx );
		}
	}
}

/** Legacy constructor name. Same function as {@link CSMovementMotor}. */
export { CSMovementMotor as MovementMotor };
