// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Component } from "@cse/core/Engine/Core/Component";
import { ECollisionLayer } from "@cse/core/Engine/Core/CollisionLayer";
import {
	Comp,
	Ent,
	type FEntityManifest,
} from "@cse/core/Engine/Core/EntityManifest";
import { Despawn, CSEntityPool } from "@cse/core/Engine/Core/EntityPool";
import { Shapes } from "@cse/core/Engine/Core/Shapes";
import { RigidBody } from "@cse/core/Engine/Components/Physics/PhysicsBodies";
import { SdfBody } from "@cse/core/Engine/Components/Sdf/SdfBody";
import { LegacyToBlenderVector } from "@cse/core/Engine/Math/WorldBasis";
import { FVec3 } from "@cse/core/Engine/Math/Vec3";
import { ESdfOp, ESdfShape } from "@cse/sdf";

/**
 * Fires balls of the SDF world (rigid bodies drawn as SDF spheres, on a
 * layer of their own: they don't melt into what they hit) at whatever is in
 * front of it (+Y), sweeping side to side; each lives `Life` seconds and
 * goes back to the pool.
 */
export class CSdfCannon extends Component {
	/** Seconds between two shots. */
	public Every = 0.35;

	/** Metres per second. */
	public Speed = 26;

	/**
	 * Metres per second up: the drop over the flight made up, so the balls
	 * hit at the height they're fired from.
	 */
	public Lift = 2.3;

	/** Balls in the air at most (the pool's size). */
	public InFlight = 8;

	/** Radians either side it sweeps. */
	public Sweep = 0.35;

	public Fired = 0;

	private _pool: CSEntityPool | null = null;

	private _timer = 0;

	public override Update( dt: number ): void {
		this._pool ??= new CSEntityPool(
			this.Engine.World,
			CSdfCannon.BallInternal,
			{ MaxSize: this.InFlight },
		);
		this._timer += dt;
		while ( this._timer >= this.Every ) {
			this._timer -= this.Every;
			this.FireInternal();
		}
	}

	private FireInternal(): void {
		const yaw = Math.sin( this.Fired++ * 0.9 ) * this.Sweep;
		const velocity = new FVec3(
			Math.sin( yaw ) * this.Speed,
			Math.cos( yaw ) * this.Speed,
			this.Lift,
		);

		this._pool!.Acquire( this.Transform.Position.Clone(), ( ball ) => {
			ball.RequireComponent( CLaunch ).Velocity = velocity;
		} );
	}

	private static BallInternal(): FEntityManifest {
		return Ent( "Shot", [
			Comp(
				RigidBody,
				{
					Shape: Shapes.Sphere( 0.25 ),
					Mass: 4,
					Layer: ECollisionLayer.Prop,
					ContinuousDetection: true,
				},
			),
			Comp( SdfBody, {
				Shape: ESdfShape.Sphere,
				Params: [ 0.25, 0, 0, 0 ],
				Op: ESdfOp.Union,
				SmoothK: 0,
				MaterialId: 6,
				Layer: 2,
				Mask: 2,
			} ),
			Comp( CLaunch ),
		] );
	}
}

/**
 * Sets off a body with a velocity when it starts (again, out of a pool), and
 * sends it back after `Life` seconds.
 */
export class CLaunch extends Component {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const velocity = props["Velocity"] as FVec3 | undefined;

		return velocity
			? {
				...props,
				Velocity: FVec3.FromTuple(
					LegacyToBlenderVector(
						[velocity.X, velocity.Y, velocity.Z],
					),
				),
			}
			: { ...props };
	}

	private readonly _velocity = new FVec3();

	/**
	 * Native Blender velocity; assignments copy data, preserving the live
	 * vector.
	 */
	public get Velocity(): FVec3 {
		return this._velocity;
	}

	public set Velocity( value: FVec3 ) {
		this._velocity.CopyFrom( value );
	}

	public Life = 4;

	private _age = 0;

	public override Start(): void {
		this.GoInternal();
	}

	public override OnEnable(): void {
		this.GoInternal();
	}

	public override Update( dt: number ): void {
		this._age += dt;
		if ( this._age >= this.Life ) {
			Despawn( this.Entity );
		}
	}

	private GoInternal(): void {
		this._age = 0;
		this.Entity.RequireComponent( RigidBody )
			.SetLinearVelocity( this.Velocity );
	}
}

/** @deprecated Use CSdfCannon. */
export { CSdfCannon as SdfCannon };

/** @deprecated Use CLaunch. */
export { CLaunch as Launch };
