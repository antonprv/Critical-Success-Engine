// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Code of guide 04 (docs/en/guides/04-physics.md).

// <<imports
import { ECollisionLayer } from "../Engine/Core/CollisionLayer";
import { CComponent } from "../Engine/Core/Component";
import type { CSEntity } from "../Engine/Core/Entity";
import { RigidBody } from "../Engine/Components/Physics/PhysicsBodies";
import { FVec3 } from "../Engine/Math/Vec3";
// >>

// <<bumper
/**
 * Pushes any rigid body that hits this entity away from it. Put it next to a
 * StaticBody (or any body).
 */
export class CBumper extends CComponent {
	public Strength = 8;

	public override OnCollisionEnter( other: CSEntity ): void {
		const body = other.GetComponent( RigidBody );

		if ( !body ) {
			return;
		}

		const away = other.Transform.Position.Sub( this.Transform.Position );
		away.Z = 0.3; // a little lift
		body.ApplyImpulse( away.Normalized().Mul( this.Strength ) );
	}
}
// >>

// <<range-finder
/**
 * Shows the distance to whatever is in front of this entity. Physics queries
 * are asynchronous: they return promises.
 */
export class CRangeFinder extends CComponent {
	public MaxDistance = 50;

	private _inFlight = false;

	public override OnPhysicsUpdate(): void {
		if ( this._inFlight ) {
			return;
		} // one question at a time
		this._inFlight = true;

		const forward = this.Transform.Rotation.Rotate( FVec3.Forward() );

		void this.Engine.Physics
			.SweepSphere(
				this.Transform.Position, forward, this.MaxDistance, 0.05,
				ECollisionLayer.All, ECollisionLayer.World | ECollisionLayer.Prop,
				this.Entity.Id,
			)
			.then( ( result ) => {
				this._inFlight = false;
				this.Engine.Ui.SetHud(
					"range",
					result.hit
						? `Range: ${ result.distance.toFixed( 1 ) } m`
						: "Range: -",
				);
			} );
	}
}
// >>

/** @deprecated Use CBumper. */
export { CBumper as Bumper };

/** @deprecated Use CRangeFinder. */
export { CRangeFinder as RangeFinder };
