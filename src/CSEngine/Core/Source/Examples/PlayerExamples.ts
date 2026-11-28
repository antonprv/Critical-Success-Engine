// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Code of guide 05 (docs/en/guides/05-player-and-camera.md).

// <<imports
import { Comp, Ent, type FEntityManifest } from "../Engine/Core/EntityManifest";
import { MeshForShape, Shapes } from "../Engine/Core/Shapes";
import { CameraComponent } from "../Engine/Components/Camera/CameraComponent";
import { MeshRenderer } from "../Engine/Components/MeshRenderer";
import {
	EMovementPreset,
	MovementTrait,
	MProfile,
	type IMovementTrait,
	type FMovementContext,
} from "../Engine/Components/Mover/MovementTypes";
import { MoverComponent } from "../Engine/Components/Mover/MoverComponent";
import { FVec3 } from "../Engine/Math/Vec3";
// >>

// <<tuned-player
const PlayerShape = Shapes.Capsule( 0.5, 2 );

/**
 * A faster, floatier player: profile values override the defaults for every
 * movement mode.
 */
export const TunedPlayer: FEntityManifest = Ent( "Player", [
	Comp(
		MeshRenderer,
		{ Mesh: MeshForShape( PlayerShape ), Color: [0.9, 0.9, 0.95] },
	),
	Comp( MoverComponent, {
		InitialMode: EMovementPreset.Hybrid,
		Profile: Object.assign(
			new MProfile(),
			{ MaxSpeed: 9, JumpHeight: 2.4, AirMaxSpeed: 10, CoyoteTime: 0.2 },
		),
	} ),
], { position: [0, 1.2, 8], tags: ["player"] } );

export const TunedCamera: FEntityManifest = Ent( "Camera", [
	Comp(
		CameraComponent,
		{
			TargetName: "Player",
			EyeHeight: 0.6,
			ThirdPerson: true,
			ArmLength: 6,
			FovDegrees: 80,
			MouseSensitivity: 0.08,
		},
	),
] );
// >>

// <<wind-trait
/**
 * A steady sideways push while airborne. A trait is one small piece of
 * movement: it gets the velocity and changes it.
 */
export class CSWindTrait extends MovementTrait {
	public Push = new FVec3( 3, 0, 0 ); // m/s^2

	public override Process(
		ctx: FMovementContext,
		velocity: FVec3,
		delta: number,
	): void {
		if ( ctx.IsOnFloor ) {
			return;
		}
		velocity.AddInPlace( this.Push.Mul( delta ) );
	}
}

/**
 * The default Quake-style movement plus wind. Use with
 * `Comp(CWindyMover, { InitialMode: EMovementPreset.Custom })`.
 */
export class CWindyMover extends MoverComponent {
	protected override GetCustomTraits(): IMovementTrait[] {
		// The default mode's traits (built by the base class), plus wind on
		// top.
		return [
			...this.BuildTraitsForPresetProtected(
				EMovementPreset.QuakeStrafeDoom2016,
			),
			new CSWindTrait(),
		];
	}
}
// >>

/** @deprecated Use CSWindTrait. */
export { CSWindTrait as WindTrait };

/** @deprecated Use CWindyMover. */
export { CWindyMover as WindyMover };
