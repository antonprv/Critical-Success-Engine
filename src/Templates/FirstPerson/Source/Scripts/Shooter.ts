// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// The First Person sample's gun. The engine keeps the projectile and the pool.

import {
	CCameraComponent,
} from "@cse/core/Engine/Components/Camera/CameraComponent";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import { CRigidBody } from "@cse/core/Engine/Components/Physics/PhysicsBodies";
import {
	CProjectile,
	type IProjectileHitListener,
} from "@cse/core/Engine/Components/Physics/Projectile";
import { ECollisionLayer } from "@cse/core/Engine/Core/CollisionLayer";
import { CComponent } from "@cse/core/Engine/Core/Component";
import type { CSEntity } from "@cse/core/Engine/Core/Entity";
import { Comp, Ent } from "@cse/core/Engine/Core/EntityManifest";
import { CSEntityPool } from "@cse/core/Engine/Core/EntityPool";
import { MeshForShape, Shapes } from "@cse/core/Engine/Core/Shapes";
import { FVec3 } from "@cse/core/Engine/Math/Vec3";
import type { CSInputService } from "@cse/core/Engine/Services/InputService";

/**
 * Click to shoot. Bullets come from a pool of `MaxBullets`; when all are in
 * flight, the oldest one is reused.
 */
export class CShooter extends CComponent {
	public CameraName = "Camera";

	public Speed = 40;

	public MaxBullets = 32;

	/** How many shots it has fired (what a HUD's counter shows). */
	public ShotsFired = 0;

	/** The action that fires a shot. */
	public FireAction = "Fire";

	private _bullets: CSEntityPool | null = null;

	public override OnInputUpdate( input: CSInputService ): void {
		if ( !input.ActionJustPressed( this.FireAction ) ) {
			return;
		}

		const camera = this.Engine.World.FindByName( this.CameraName )
			?.GetComponent( CCameraComponent );

		if ( !camera ) {
			return;
		}

		const forward = camera.GetForwardDirection();
		this._bullets ??= new CSEntityPool(
			this.Engine.World,
			CShooter.BulletInternal,
			{ MaxSize: this.MaxBullets },
		);
		this.ShotsFired++;
		this._bullets.Acquire(
			forward.Mul( 1.2 ).Add( camera.Transform.Position ),
			( bullet ) => {
				bullet.RequireComponent( CProjectile ).Velocity.Set(
					forward.X * this.Speed, forward.Y * this.Speed,
					forward.Z * this.Speed,
				);
			},
		);
	}

	private static BulletInternal() {
		const shape = Shapes.Sphere( 0.1 );

		return Ent( "Bullet", [
			Comp(
				MeshRenderer,
				{ Mesh: MeshForShape( shape ), Color: [1, 0.8, 0.2] },
			),
			Comp(
				CProjectile,
				{
					Radius: 0.1,
					ApplyGravity: true,
					Gravity: -4,
					MaxLifetimeSeconds: 4,
					Mask: ECollisionLayer.World | ECollisionLayer.Prop,
				},
			),
			Comp( CBulletHit ),
		] );
	}
}

/**
 * Pushes rigid bodies a projectile hits (IProjectileHitListener: called once on
 * the first hit).
 */
export class CBulletHit extends CComponent implements IProjectileHitListener {
	public PushStrength = 4;

	public OnProjectileHit(
		point: FVec3,
		_normal: FVec3,
		hit: CSEntity | undefined,
	): void {
		const body = hit?.GetComponent( CRigidBody );

		if ( !body ) {
			return;
		}

		const direction = this.Entity.RequireComponent( CProjectile ).Velocity
			.Normalized();
		body.ApplyImpulse( direction.Mul( this.PushStrength ), point );
	}
}

/** @deprecated Use the C-prefixed component names. */
export { CShooter as Shooter, CBulletHit as BulletHit };
