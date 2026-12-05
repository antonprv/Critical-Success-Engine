// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Example gameplay scripts. Each one is a plain Component: a few public fields
// (settable from a manifest with Comp(...)) and the hooks it cares about. This
// is what "scripting like in Godot" looks like in this engine.

import { FMath } from "@cse/fastmath";
import { CComponent } from "../Core/Component";
import type { CSEntity } from "../Core/Entity";
import { MeshRenderer } from "../Components/MeshRenderer";
import { CRigidBody } from "../Components/Physics/PhysicsBodies";
import { CTriggerArea } from "../Components/Physics/TriggerAreas";
import { FVec3, type FVec3Tuple } from "../Math/Vec3";
import { LegacyToBlenderVector } from "../Math/WorldBasis";
import type { CSInputService } from "../Services/InputService";

export { CHudText, CSpinner, HudText, Spinner } from "./PresentationScripts";

/** Space = kick this rigid body upwards (the original demo's jumping ball). */
export class CJumpOnSpace extends CComponent {
	public Impulse = 6;

	/** The action that kicks the body. */
	public JumpAction = "Jump";

	public override OnInputUpdate( input: CSInputService ): void {
		if ( input.ActionJustPressed( this.JumpAction ) ) {
			this.Entity.RequireComponent( CRigidBody )
				.ApplyLegacyImpulse( new FVec3( 0, this.Impulse, 0 ) );
		}
	}
}

/**
 * Prints a toast + recolours the entity's mesh while something stands inside
 * the trigger volume.
 */
export class CTriggerZone extends CTriggerArea {
	public IdleColor: FVec3Tuple = [0.2, 0.6, 0.9];

	public ActiveColor: FVec3Tuple = [0.2, 0.9, 0.35];

	protected override OnBodyEntered( body: CSEntity ): void {
		this.Entity.GetComponent( MeshRenderer )?.SetColor( this.ActiveColor );
		this.Engine.Ui.Toast( `${ body.Name } entered ${ this.Entity.Name }` );
	}

	protected override OnBodyExited( body: CSEntity ): void {
		if ( this.BodiesInside.size === 0 ) {
			this.Entity.GetComponent( MeshRenderer )
				?.SetColor( this.IdleColor );
		}
		this.Engine.Ui.Toast( `${ body.Name } left ${ this.Entity.Name }` );
	}
}

/**
 * Moves a kinematic body back and forth along an axis. Must be listed BEFORE
 * KinematicBody in the manifest: components run top to bottom, and
 * KinematicBody pushes whatever pose is on the Transform at that moment to the
 * simulation.
 */
export class CPlatformMover extends CComponent {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const axis = props["Axis"] as FVec3Tuple | undefined;

		return axis
			? { ...props, Axis: LegacyToBlenderVector( axis ) }
			: { ...props };
	}

	public Axis: FVec3Tuple = [0, 0, 1];

	public Distance = 2;

	public PeriodSeconds = 4;

	private _origin = new FVec3();

	private _time = 0;

	public override Start(): void {
		this._origin = this.Transform.Position.Clone();
	}

	public override OnPhysicsUpdate( dt: number ): void {
		this._time += dt;
		const offset = FMath.FastSin(
			( this._time / this.PeriodSeconds ) * FMath.PI * 2,
		) * this.Distance;
		const position = this._origin.Add(
			FVec3.FromTuple( this.Axis ).Normalized()
				.Mul( offset ),
		);
		this.Transform.Position.CopyFrom( position );
	}
}

/** @deprecated Use the C-prefixed component names. */
export {
	CJumpOnSpace as JumpOnSpace,
	CTriggerZone as TriggerZone,
	CPlatformMover as PlatformMover,
};
