// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	CSClampedAirControlTrait, CSDoom3AccelerateTrait, CSDoom3FrictionTrait,
	CSDoom3GroundAccelTrait, CSDoom3JumpTrait,
	CSGravityTrait, CSGroundAccelerationTrait, CSGroundFrictionTrait,
	CSHybridAirControlTrait, CSHybridGroundTrait,
	CSJumpTrait, CSNoFrictionTrait, CSQuakeAirStrafeTrait,
	CSRealisticGroundAccelTrait, CSSmoothStopTrait, CSStrafeAirControlTrait,
} from "./Traits/Traits";
import {
	Doom3Constants, EMovementPreset, type IMovementPreset,
	type IMovementProfile, type IMovementTrait,
} from "./MovementTypes";

// Ports of Framework.Components.Mover.Presets.* - the trait list (order
// matters) plus a default profile each.

class CSDoom3Preset implements IMovementPreset {
	public Build(): IMovementTrait[] {
		return [
			new CSDoom3JumpTrait(),
			new CSDoom3FrictionTrait(),
			new CSDoom3AccelerateTrait(),
			new CSGravityTrait(),
		];
	}

	public SetDefaultProfile( profile: IMovementProfile ): void {
		profile.MaxSpeed = 76 * Doom3Constants.InchesToMeters;
	}
}

class CSHybridPreset implements IMovementPreset {
	public Build(): IMovementTrait[] {
		return [
			new CSGravityTrait(),
			new CSJumpTrait(),
			new CSHybridGroundTrait(),
			new CSHybridAirControlTrait(),
		];
	}

	public SetDefaultProfile( profile: IMovementProfile ): void {
		profile.GroundAcceleration = 14; // lerp speed on ground
		profile.MaxSpeed = 6;
		profile.AirMaxSpeed = 5;
		profile.AirControl = 5;          // lerp speed in air
		profile.JumpHeight = 1.2;
		profile.JumpBufferTime = 0.15;
		profile.CoyoteTime = 0.15;
	}
}

class CSQuakePreset implements IMovementPreset {
	public Build(): IMovementTrait[] {
		return [
			new CSGravityTrait(),
			new CSJumpTrait(),
			new CSGroundAccelerationTrait(),
			new CSQuakeAirStrafeTrait(),
			new CSNoFrictionTrait(),
		];
	}

	public SetDefaultProfile( profile: IMovementProfile ): void {
		profile.GroundAcceleration = 25;
		profile.MaxSpeed = 7;
		profile.AirAcceleration = 10;
		profile.AirMaxSpeed = 0.7; // low cap = strafe-jump physics
		profile.JumpHeight = 1.5;
		profile.JumpBufferTime = 0.12;
		profile.CoyoteTime = 0.12;
	}
}

class CSQuakeStrafeDoom2016Preset implements IMovementPreset {
	public Build(): IMovementTrait[] {
		return [
			new CSGravityTrait(),
			// buffered + coyote - swap for CSDoom3JumpTrait
			new CSJumpTrait(),
			// ground stopping friction, PM_FRICTION (air friction = 0, harmless
			// here)
			new CSDoom3FrictionTrait(),
			// ground accel, PM_ACCELERATE curve
			new CSDoom3GroundAccelTrait(),
			// air: Quake strafe mechanic + Doom3 curve + generous cap
			new CSStrafeAirControlTrait(),
		];
	}

	public SetDefaultProfile( profile: IMovementProfile ): void {
		profile.MaxSpeed = 7;
		profile.AirAcceleration = 6;
		profile.AirMaxSpeed = 9;
		profile.JumpHeight = 1.4;
		profile.JumpBufferTime = 0.12;
		profile.CoyoteTime = 0.12;
	}
}

class CSRealisticPreset implements IMovementPreset {
	public Build(): IMovementTrait[] {
		return [
			new CSGravityTrait(), new CSJumpTrait(),
			new CSGroundFrictionTrait(),
			new CSRealisticGroundAccelTrait(), new CSSmoothStopTrait(),
			new CSClampedAirControlTrait(),
		];
	}

	public SetDefaultProfile( profile: IMovementProfile ): void {
		profile.GroundAcceleration = 20;
		profile.MaxSpeed = 5;
		profile.GroundFriction = 10;
		profile.AirAcceleration = 4;
		profile.AirMaxSpeed = 4;
		profile.AirControl = 1.5;
		profile.JumpHeight = 1.2;
		profile.JumpBufferTime = 0.10;
		profile.CoyoteTime = 0.10;
	}
}

/**
 * Port of MovementPresetFactory. `Custom` has no preset object (the mover
 * assembles its own trait list).
 */
export function CreateMovementPreset( preset: EMovementPreset ): IMovementPreset
	| null {
	switch ( preset ) {
		case EMovementPreset.Doom3: return new CSDoom3Preset();
		case EMovementPreset.Hybrid: return new CSHybridPreset();
		case EMovementPreset.Quake: return new CSQuakePreset();
		case EMovementPreset.QuakeStrafeDoom2016:
			return new CSQuakeStrafeDoom2016Preset();
		case EMovementPreset.Realistic: return new CSRealisticPreset();
		default: return null;
	}
}
