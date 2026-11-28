// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Direct ports of Framework.Components.Mover.Traits.* (Common, Quake, Doom3,
// Hybrid, Realistic, Custom). Each trait is a few lines of velocity math;
// `velocity` is mutated in place, exactly like `ref Vector3 velocity` in the C#
// version.

import { FMath } from "@cse/fastmath";
import { FVec3 } from "../../../Math/Vec3";
import {
	Doom3Constants,
	CSMovementTrait,
	type FMovementContext,
} from "../MovementTypes";

/**
 * Quake's PM_Accelerate: adds up to `accelSpeed` along `wishDir`, never past
 * `wishSpeed` in that direction.
 */
function AccelerateAlong(
	velocity: FVec3,
	wishDir: FVec3,
	wishSpeed: number,
	accelSpeed: number,
): void {
	const addSpeed = wishSpeed - velocity.Dot( wishDir );

	if ( addSpeed <= 0 ) {
		return;
	}
	velocity.AddInPlace( wishDir.Mul( FMath.Min( accelSpeed, addSpeed ) ) );
}

//#region Common

export class CSGravityTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( ctx.IsOnFloor ) {
			if ( velocity.Z < 0 ) {
				velocity.Z = 0;
			}
			return;
		}
		velocity.X += ctx.Gravity.X * delta;
		velocity.Z += ctx.Gravity.Z * delta;
		velocity.Y += ctx.Gravity.Y * delta;
	}
}

/**
 * Jump with a "buffer" (press slightly before landing still jumps) and "coyote
 * time" (slightly after leaving a ledge).
 */
export class CSJumpTrait extends CSMovementTrait {
	private _jumpBuffer = 0; // seconds remaining in the jump buffer window

	private _coyote = 0;     // seconds remaining in the coyote window

	public override PreProcess( ctx: FMovementContext ): void {
		if ( ctx.JumpRequested ) {
			this._jumpBuffer = ctx.Profile.JumpBufferTime;
		}

		if ( ctx.IsOnFloor ) {
			this._coyote = ctx.Profile.CoyoteTime;
		}
		else {
			this._coyote -= ctx.Delta;
		} // ctx.Delta is injected by the motor before PreProcess
	}

	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		this._jumpBuffer -= delta;

		if ( this._jumpBuffer > 0 && this._coyote > 0 ) {
			const gravity = FMath.Max( 0.0001, -ctx.Gravity.Z );
			velocity.Z = FMath.Sqrt( 2 * gravity * ctx.Profile.JumpHeight );
			this._jumpBuffer = 0;
			this._coyote = 0;
			ctx.JumpConsumed = true;
		}
	}
}

//#endregion

//#region Quake

export class CSGroundAccelerationTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( !ctx.IsOnFloor ) {
			return;
		}

		const wishDir = ctx.WishDirection;

		if ( wishDir.IsNearlyZero() ) {
			return;
		}

		const wishVel = wishDir.Mul( ctx.Profile.MaxSpeed );
		const deltaVel = wishVel.Sub( velocity );
		deltaVel.Z = 0;

		const deltaVelLen = deltaVel.Length();

		if ( deltaVelLen < 0.001 ) {
			return;
		}

		let accel = ctx.Profile.GroundAcceleration * delta;

		if ( accel > deltaVelLen ) {
			accel = deltaVelLen;
		}

		velocity.AddInPlace( deltaVel.Normalized().Mul( accel ) );
	}
}

export class CSNoFrictionTrait extends CSMovementTrait {
	/**
	 * Per-tick multiplier applied to horizontal speed when grounded with no
	 * input (tick-rate dependent, like the original).
	 */
	public PassiveDamping = 0.98;

	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		_delta: number,
	): void {
		if ( !ctx.IsOnFloor ) {
			return;
		}
		if ( ctx.WishDirection.Length() > 0.01 ) {
			return;
		}

		velocity.X *= this.PassiveDamping;
		velocity.Y *= this.PassiveDamping;
	}
}

export class CSQuakeAirStrafeTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( ctx.IsOnFloor ) {
			return;
		}

		const wishDir = ctx.WishDirection;

		if ( wishDir.IsNearlyZero() ) {
			return;
		}

		AccelerateAlong(
			velocity,
			wishDir,
			ctx.Profile.AirMaxSpeed,
			ctx.Profile.AirAcceleration * delta,
		);
	}
}

//#endregion

//#region Doom 3

export class CSDoom3AccelerateTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		const inputMag = FMath.Min( ctx.WishDirection.Length(), 1 );

		if ( inputMag < 0.0001 ) {
			return;
		}

		const wishdir = ctx.WishDirection.Normalized();
		const wishspeed = ctx.Profile.MaxSpeed * inputMag;
		const accel = ctx.IsOnFloor
			? Doom3Constants.PM_ACCELERATE
			: Doom3Constants.PM_AIRACCELERATE;

		AccelerateAlong(
			velocity,
			wishdir,
			wishspeed,
			accel * delta * wishspeed,
		);
	}
}

export class CSDoom3FrictionTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		const vel = velocity.Clone();

		if ( ctx.IsOnFloor ) {
			vel.Z = 0;
		}

		const speed = vel.Length();

		if ( speed < 1.0 * Doom3Constants.InchesToMeters ) {
			if ( FMath.Abs( velocity.Z ) < 1e-5 ) {
				velocity.Set( 0, 0, 0 );
			}
			else {
				velocity.Set( 0, 0, velocity.Z );
			}
			return;
		}

		let drop = 0;
		const k = Doom3Constants.InchesToMeters;

		if ( ctx.IsOnFloor ) {
			const stop = Doom3Constants.PM_STOPSPEED * k;
			const control = speed < stop ? stop : speed;
			drop += control * Doom3Constants.PM_FRICTION * delta;
		} else {
			drop += speed * Doom3Constants.PM_AIRFRICTION * delta;
		}

		let newSpeed = speed - drop;

		if ( newSpeed < 0 ) {
			newSpeed = 0;
		}

		velocity.MulInPlace( newSpeed / speed );
	}
}

/**
 * Jump straight off the ground at a height given in inches - no buffering, no
 * coyote time (Doom 3 style).
 */
export class CSDoom3JumpTrait extends CSMovementTrait {
	public MaxJumpHeightInches = 48;

	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		_delta: number,
	): void {
		if ( !ctx.IsOnFloor || !ctx.JumpRequested ) {
			return;
		}

		const g = FMath.Max( ctx.Gravity.Length(), 0.0001 );
		const h = this.MaxJumpHeightInches * Doom3Constants.InchesToMeters;
		velocity.Z = FMath.Sqrt( 2 * h * g );
		ctx.JumpConsumed = true;
	}
}

//#endregion

//#region Custom (the QuakeStrafeDoom2016 preset's building blocks)

export class CSDoom3GroundAccelTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( !ctx.IsOnFloor ) {
			return;
		}

		const inputMag = FMath.Min( ctx.WishDirection.Length(), 1 );

		if ( inputMag < 0.0001 ) {
			return;
		}

		const wishdir = ctx.WishDirection.Normalized();
		const wishspeed = ctx.Profile.MaxSpeed * inputMag;

		AccelerateAlong(
			velocity,
			wishdir,
			wishspeed,
			Doom3Constants.PM_ACCELERATE * delta * wishspeed,
		);
	}
}

export class CSStrafeAirControlTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( ctx.IsOnFloor ) {
			return;
		}

		const wishDir = ctx.WishDirection;

		if ( wishDir.IsNearlyZero() ) {
			return;
		}

		const wishSpeed = ctx.Profile.AirMaxSpeed;
		AccelerateAlong(
			velocity,
			wishDir,
			wishSpeed,
			ctx.Profile.AirAcceleration * delta * wishSpeed,
		);
	}
}

//#endregion

//#region Hybrid

export class CSHybridGroundTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( !ctx.IsOnFloor ) {
			return;
		}

		const target = ctx.WishDirection.Mul( ctx.Profile.MaxSpeed );
		const horizontal = new FVec3( velocity.X, velocity.Y, 0 ).Lerp(
			target,
			ctx.Profile.GroundAcceleration * delta,
		);

		velocity.X = horizontal.X;
		velocity.Y = horizontal.Y;
	}
}

/**
 * Pulls horizontal velocity towards `AirMaxSpeed` along the wish direction,
 * `AirControl` per second, in the air only.
 */
export abstract class CSLerpAirControlTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( ctx.IsOnFloor ) {
			return;
		}

		const wishDir = ctx.WishDirection;

		if ( wishDir.IsNearlyZero() ) {
			return;
		}

		const target = wishDir.Mul( ctx.Profile.AirMaxSpeed );
		const horizontal = new FVec3( velocity.X, velocity.Y, 0 ).Lerp(
			target,
			ctx.Profile.AirControl * delta,
		);

		velocity.X = horizontal.X;
		velocity.Y = horizontal.Y;
	}
}

export class CSHybridAirControlTrait extends CSLerpAirControlTrait {
}

//#endregion

//#region Realistic

export class CSGroundFrictionTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( !ctx.IsOnFloor ) {
			return;
		}

		const speed = new FVec3( velocity.X, velocity.Y, 0 ).Length();

		if ( speed < 0.001 ) {
			return;
		}

		const drop = speed * ctx.Profile.GroundFriction * delta;
		const newSpeed = FMath.Max( speed - drop, 0 );
		const scale = newSpeed / speed;

		velocity.X *= scale;
		velocity.Y *= scale;
	}
}

export class CSRealisticGroundAccelTrait extends CSMovementTrait {
	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( !ctx.IsOnFloor ) {
			return;
		}

		const wishDir = ctx.WishDirection;

		if ( wishDir.IsNearlyZero() ) {
			return;
		}

		const horizontal = new FVec3( velocity.X, velocity.Y, 0 );
		const currentSpeed = horizontal.Dot( wishDir );
		const addSpeed = ctx.Profile.MaxSpeed - currentSpeed;

		if ( addSpeed <= 0 ) {
			return;
		}

		let accel = ctx.Profile.GroundAcceleration * delta;

		if ( accel > addSpeed ) {
			accel = addSpeed;
		}

		velocity.X += wishDir.X * accel;
		velocity.Y += wishDir.Y * accel;
	}
}

export class CSSmoothStopTrait extends CSMovementTrait {
	public StopLerpSpeed = 10;

	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( !ctx.IsOnFloor ) {
			return;
		}
		if ( ctx.WishDirection.Length() > 0.01 ) {
			return;
		}

		const horizontal = new FVec3( velocity.X, velocity.Y, 0 ).Lerp(
			new FVec3(),
			this.StopLerpSpeed * delta,
		);
		velocity.X = horizontal.X;
		velocity.Y = horizontal.Y;
	}
}

export class CSClampedAirControlTrait extends CSLerpAirControlTrait {
}

/** Legacy constructor name. Same function as {@link CSGravityTrait}. */
export { CSGravityTrait as GravityTrait };

/** Legacy constructor name. Same function as {@link CSJumpTrait}. */
export { CSJumpTrait as JumpTrait };

/**
 * Legacy constructor name. Same function as {@link CSGroundAccelerationTrait}.
 */
export { CSGroundAccelerationTrait as GroundAccelerationTrait };

/** Legacy constructor name. Same function as {@link CSNoFrictionTrait}. */
export { CSNoFrictionTrait as NoFrictionTrait };

/** Legacy constructor name. Same function as {@link CSQuakeAirStrafeTrait}. */
export { CSQuakeAirStrafeTrait as QuakeAirStrafeTrait };

/** Legacy constructor name. Same function as {@link CSDoom3AccelerateTrait}. */
export { CSDoom3AccelerateTrait as Doom3AccelerateTrait };

/** Legacy constructor name. Same function as {@link CSDoom3FrictionTrait}. */
export { CSDoom3FrictionTrait as Doom3FrictionTrait };

/** Legacy constructor name. Same function as {@link CSDoom3JumpTrait}. */
export { CSDoom3JumpTrait as Doom3JumpTrait };

/**
 * Legacy constructor name. Same function as {@link CSDoom3GroundAccelTrait}.
 */
export { CSDoom3GroundAccelTrait as Doom3GroundAccelTrait };

/**
 * Legacy constructor name. Same function as {@link CSStrafeAirControlTrait}.
 */
export { CSStrafeAirControlTrait as StrafeAirControlTrait };

/** Legacy constructor name. Same function as {@link CSHybridGroundTrait}. */
export { CSHybridGroundTrait as HybridGroundTrait };

/** Legacy constructor name. Same function as {@link CSLerpAirControlTrait}. */
export { CSLerpAirControlTrait as LerpAirControlTrait };

/**
 * Legacy constructor name. Same function as {@link CSHybridAirControlTrait}.
 */
export { CSHybridAirControlTrait as HybridAirControlTrait };

/** Legacy constructor name. Same function as {@link CSGroundFrictionTrait}. */
export { CSGroundFrictionTrait as GroundFrictionTrait };

/**
 * Legacy constructor name. Same function as
 * {@link CSRealisticGroundAccelTrait}.
 */
export { CSRealisticGroundAccelTrait as RealisticGroundAccelTrait };

/** Legacy constructor name. Same function as {@link CSSmoothStopTrait}. */
export { CSSmoothStopTrait as SmoothStopTrait };

/**
 * Legacy constructor name. Same function as {@link CSClampedAirControlTrait}.
 */
export { CSClampedAirControlTrait as ClampedAirControlTrait };

//#endregion
