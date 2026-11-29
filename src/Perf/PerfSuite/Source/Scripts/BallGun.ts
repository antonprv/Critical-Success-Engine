// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { Component } from "@cse/core/Engine/Core/Component";
import { ECollisionLayer } from "@cse/core/Engine/Core/CollisionLayer";
import {
	Comp,
	Ent,
	type FEntityManifest,
} from "@cse/core/Engine/Core/EntityManifest";
import { CSEntityPool } from "@cse/core/Engine/Core/EntityPool";
import { MeshForShape, Shapes } from "@cse/core/Engine/Core/Shapes";
import { MeshRenderer } from "@cse/core/Engine/Components/MeshRenderer";
import { RigidBody } from "@cse/core/Engine/Components/Physics/PhysicsBodies";
import { FVec3 } from "@cse/core/Engine/Math/Vec3";
import { CLaunch } from "./SdfCannon";

/**
 * Fires small fast balls (plain rigid bodies, the engine's default collision
 * detection) along +Y at whatever stands in front of it: a thin wall that a
 * ball must not pass through, however fast it flies.
 */
export class CBallGun extends Component {
	/** Seconds between two shots. */
	public Every = 0.2;

	/** Metres per second. */
	public Speed = 40;

	/** Balls in the air at most (the pool's size). */
	public InFlight = 16;

	public Fired = 0;

	private _pool: CSEntityPool | null = null;

	private _timer = 0;

	public override Update( dt: number ): void {
		this._pool ??= new CSEntityPool(
			this.Engine.World,
			CBallGun.BallInternal,
			{ MaxSize: this.InFlight },
		);
		this._timer += dt;
		while ( this._timer >= this.Every ) {
			this._timer -= this.Every;
			this.FireInternal();
		}
	}

	private FireInternal(): void {
		// a little sideways each shot, so they don't follow one another's path
		const side = Math.sin( this.Fired++ * 1.7 ) * 2;
		const velocity = new FVec3( side, this.Speed, 0.5 );

		this._pool!.Acquire( this.Transform.Position.Clone(), ( ball ) => {
			ball.RequireComponent( CLaunch ).Velocity = velocity;
		} );
	}

	private static BallInternal(): FEntityManifest {
		return Ent( "Shot", [
			Comp(
				MeshRenderer,
				{
					Mesh: MeshForShape( Shapes.Sphere( 0.12 ) ),
					Color: [ 0.95, 0.95, 0.3 ],
				},
			),
			Comp(
				RigidBody,
				{
					Shape: Shapes.Sphere( 0.12 ),
					Mass: 0.5,
					Layer: ECollisionLayer.Prop,
				},
			),
			Comp( CLaunch ),
		] );
	}
}

/** @deprecated Use CBallGun. */
export { CBallGun as BallGun };
