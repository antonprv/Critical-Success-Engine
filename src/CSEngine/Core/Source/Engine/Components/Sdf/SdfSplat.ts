// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	ALL_LAYERS,
	ESdfOp,
	ESdfShape,
} from "@cse/sdf";
import { CComponent } from "../../Core/Component";
import type { CSEntity } from "../../Core/Entity";
import { FVec3 } from "../../Math/Vec3";
import {
	CProjectile,
	type IProjectileHitListener,
} from "../Physics/Projectile";

/**
 * A splat in flight (plan: the SDF's L2, what sticks): put it on an entity with
 * a Projectile. While it flies it is a dynamic edit - a blob of the SDF world
 * drawn by the GPU, stretched along its velocity, merging with what it nears if
 * its mask allows - and where the projectile hits, it stays:
 * Engine.Sdf.SplatNative leaves an edit flattened against the surface. Any
 * number thrown pile up (the oldest fold into the world's base).
 */
export class CSdfSplat extends CComponent implements IProjectileHitListener {
	/** Its size (the edit it leaves keeps this volume). */
	public Radius = 0.25;

	public MaterialId = 0;

	/** Its layer and the layers it merges with, flying and stuck. */
	public Layer = 1;

	public Mask = ALL_LAYERS;

	/** How flat it lies where it landed (see FSdfSplatInit.Flatness). */
	public Flatness = 0.45;

	/** How long it stretches along its velocity: length per m/s. */
	public Stretch = 0.03;

	/**
	 * Where it hits it takes matter away instead of sticking: a crater, and
	 * shots that keep hitting the same place go through.
	 */
	public Carve = false;

	private _blob = 0;

	public override Start(): void {
		this.ShowInternal();
	}

	/** Taken out of a pool again: flying anew. */
	public override OnEnable(): void {
		this.ShowInternal();
	}

	private ShowInternal(): void {
		if ( this._blob !== 0 ) {
			return;
		}
		this._blob = this.Engine.Sdf.AddDynamicNative( {
			Shape: ESdfShape.Ellipsoid,
			Op: ESdfOp.SmoothUnion,
			Position: this.Transform.Position.ToTuple(),
			Params: [ this.Radius, this.Radius, this.Radius, 0 ],
			SmoothK: this.Radius * 0.6,
			MaterialId: this.MaterialId,
			Layer: this.Layer,
			Mask: this.Mask,
		} );
	}

	public override Update(): void {
		if ( this._blob === 0 ) {
			return;
		}

		const velocity = this.Entity.RequireComponent( CProjectile ).Velocity;
		const speed = velocity.Length();
		// longer along its flight, thinner across (its volume kept)
		const along = this.Radius * ( 1 + speed * this.Stretch );
		const across = this.Radius * Math.sqrt( this.Radius / along );
		const direction = speed > 1e-6
			? velocity.Mul( 1 / speed )
			: new FVec3( 0, 0, 1 );
		const w = 1 + direction.Z;
		const length = Math.hypot( direction.X, direction.Y, w );
		const rotation: [
			number,
			number,
			number,
			number,
		] = direction.Z < -0.999999
			? [1, 0, 0, 0]
			: [
				direction.Y === 0 ? 0 : -direction.Y / length,
				direction.X / length,
				0,
				w / length,
			];

		this.Engine.Sdf.UpdateDynamicNative( this._blob, {
			Position: this.Transform.Position.ToTuple(),
			Rotation: rotation,
			Params: [ across, across, along, 0 ],
		} );
	}

	public OnProjectileHit(
		point: FVec3,
		normal: FVec3,
		_hit: CSEntity | undefined,
	): void {
		const edit = this.Engine.Sdf.SplatNative( {
			Position: point.ToTuple(),
			Normal: normal.ToTuple(),
			Radius: this.Radius,
			Flatness: this.Flatness,
			MaterialId: this.MaterialId,
			Layer: this.Layer,
			Mask: this.Mask,
			Carve: this.Carve,
		} );

		if ( this._blob !== 0 ) {
			this.Engine.Sdf.UpdateDynamicNative( this._blob, {
				Position: [
					point.X + normal.X * this.Radius * 0.5,
					point.Y + normal.Y * this.Radius * 0.5,
					point.Z + normal.Z * this.Radius * 0.5,
				],
				Params: [ this.Radius, this.Radius, this.Radius, 0 ],
			} );
			if ( this.Engine.Sdf.HoldImpactById( this._blob, edit ) ) {
				this._blob = 0;
			}
		}
	}

	/** Back in a pool, or destroyed: no blob any more. */
	public override OnDisable(): void {
		this.HideInternal();
	}

	public override OnDestroy(): void {
		this.HideInternal();
	}

	private HideInternal(): void {
		if ( this._blob !== 0 ) {
			this.Engine.Sdf.RemoveDynamic( this._blob );
			this._blob = 0;
		}
	}
}

/** @deprecated Use the C-prefixed component names. */
export {
	CSdfSplat as SdfSplat,
};
