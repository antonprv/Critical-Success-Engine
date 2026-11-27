// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

// Example gameplay scripts. Each one is a plain Component: a few public fields
// (settable from a manifest with Comp(...)) and the hooks it cares about. This
// is what "scripting like in Godot" looks like in this engine.

import { FMath } from "@cse/fastmath";
import { ECollisionLayer } from "../Core/CollisionLayer";
import { Component } from "../Core/Component";
import { Comp, Ent } from "../Core/EntityManifest";
import { EntityPool } from "../Core/EntityPool";
import type { Entity } from "../Core/Entity";
import { MeshForShape, Shapes } from "../Core/Shapes";
import { CameraComponent } from "../Components/Camera/CameraComponent";
import { MeshRenderer } from "../Components/MeshRenderer";
import {
	Projectile,
	type IProjectileHitListener,
} from "../Components/Physics/Projectile";
import { RigidBody } from "../Components/Physics/PhysicsBodies";
import { TriggerArea } from "../Components/Physics/TriggerAreas";
import { Quat } from "../Math/Quat";
import { Vec3, type FVec3Tuple } from "../Math/Vec3";
import { LegacyToBlenderVector } from "../Math/WorldBasis";
import type { InputService } from "../Services/InputService";
import type { UiService } from "../Services/UiService";

/** Space = kick this rigid body upwards (the original demo's jumping ball). */
export class JumpOnSpace extends Component {
	public Impulse = 6;

	public override OnInputUpdate( input: InputService ): void {
		if ( input.ActionJustPressed( "Jump" ) ) {
			this.Entity.RequireComponent( RigidBody )
				.ApplyLegacyImpulse( new Vec3( 0, this.Impulse, 0 ) );
		}
	}
}

/** Static text lines on the HUD. */
export class HudText extends Component {
	public Lines: string[] = [];

	public override OnUIUpdate( ui: UiService ): void {
		// the keys made once, the lines written when one changed
		for ( let i = 0; i < this.Lines.length; i++ ) {
			const line = this.Lines[i]!;

			if ( this._shown[i] !== line ) {
				this._shown[i] = line;
				ui.SetHud(
					this._keys[i] ??= `hint.${ this.Entity.Id }.${ i }`,
					line,
				);
			}
		}
	}

	private readonly _shown: string[] = [];

	private readonly _keys: string[] = [];
}

/**
 * Prints a toast + recolours the entity's mesh while something stands inside
 * the trigger volume.
 */
export class TriggerZone extends TriggerArea {
	public IdleColor: FVec3Tuple = [0.2, 0.6, 0.9];

	public ActiveColor: FVec3Tuple = [0.2, 0.9, 0.35];

	protected override OnBodyEntered( body: Entity ): void {
		this.Entity.GetComponent( MeshRenderer )?.SetColor( this.ActiveColor );
		this.Engine.Ui.Toast( `${ body.Name } entered ${ this.Entity.Name }` );
	}

	protected override OnBodyExited( body: Entity ): void {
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
export class PlatformMover extends Component {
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

	private _origin = new Vec3();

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
			Vec3.FromTuple( this.Axis ).Normalized()
				.Mul( offset ),
		);
		this.Transform.Position.CopyFrom( position );
	}
}

/**
 * Click to shoot. Bullets come from a pool of `MaxBullets`; when all are in
 * flight, the oldest one is reused.
 */
export class Shooter extends Component {
	public CameraName = "Camera";

	public Speed = 40;

	public MaxBullets = 32;

	/** How many shots it has fired (what a HUD's counter shows). */
	public ShotsFired = 0;

	private _bullets: EntityPool | null = null;

	public override OnInputUpdate( input: InputService ): void {
		if ( !input.ActionJustPressed( "Fire" ) ) {
			return;
		}

		const camera = this.Engine.World.FindByName( this.CameraName )
			?.GetComponent( CameraComponent );

		if ( !camera ) {
			return;
		}

		const forward = camera.GetForwardDirection();
		this._bullets ??= new EntityPool(
			this.Engine.World,
			Shooter.BulletInternal,
			{ MaxSize: this.MaxBullets },
		);
		this.ShotsFired++;
		this._bullets.Acquire(
			forward.Mul( 1.2 ).Add( camera.Transform.Position ),
			( bullet ) => {
				bullet.RequireComponent( Projectile ).Velocity.Set(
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
				Projectile,
				{
					Radius: 0.1,
					ApplyGravity: true,
					Gravity: -4,
					MaxLifetimeSeconds: 4,
					Mask: ECollisionLayer.World | ECollisionLayer.Prop,
				},
			),
			Comp( BulletHit ),
		] );
	}
}

/**
 * Pushes rigid bodies a projectile hits (IProjectileHitListener: called once on
 * the first hit).
 */
export class BulletHit extends Component implements IProjectileHitListener {
	public PushStrength = 4;

	public OnProjectileHit(
		point: Vec3,
		_normal: Vec3,
		hit: Entity | undefined,
	): void {
		const body = hit?.GetComponent( RigidBody );

		if ( !body ) {
			return;
		}

		const direction = this.Entity.RequireComponent( Projectile ).Velocity
			.Normalized();
		body.ApplyImpulse( direction.Mul( this.PushStrength ), point );
	}
}

/**
 * Spins an entity around Z (script-driven transform, no physics) - the simplest
 * possible Update example.
 */
export class Spinner extends Component {
	public RadiansPerSecond = 1;

	// this frame's turn, kept: an Update that makes nothing has nothing for
	// the garbage collector (whose pauses are the frames that stutter)
	private readonly _turn = new Quat();

	public override Update( dt: number ): void {
		this.Transform.Rotation.Premultiply(
			this._turn.SetAxisAngle( 0, 0, 1, this.RadiansPerSecond * dt ),
		);
	}
}
