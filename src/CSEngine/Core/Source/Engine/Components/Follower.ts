// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { CComponent } from "../Core/Component";
import type { CSEntity } from "../Core/Entity";
import { FQuat } from "../Math/Quat";
import { FVec3, type FVec3Tuple } from "../Math/Vec3";
import { LegacyToBlenderVector } from "../Math/WorldBasis";

/**
 * Keeps this entity glued to another one (there is no transform hierarchy):
 * `Offset` is in the target's local space when `FollowRotation` is on. Uses the
 * target's interpolated pose so a physics-driven target and its follower never
 * drift apart on screen. Typical use: the little "forward" marker on the player
 * capsule.
 */
export class CFollower extends CComponent {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const offset = props["Offset"] as FVec3Tuple | undefined;

		return offset
			? { ...props, Offset: LegacyToBlenderVector( offset ) }
			: { ...props };
	}

	public TargetName = "Player";

	public Offset: FVec3Tuple = [0, 0, 0];

	public FollowRotation = true;

	private _target: CSEntity | undefined;

	private readonly _scratch = new Float64Array( 7 );

	private readonly _rotation = new FQuat();

	private readonly _offset = new FVec3();

	public override Update( _dt: number ): void {
		this._target ??= this.Engine.World.FindByName( this.TargetName );
		if ( !this._target ) {
			return;
		}

		this._target.Transform.WriteInterpolated(
			this.Engine.Time.RenderStep,
			this._scratch,
			0,
		);
		const s = this._scratch;
		// (kept objects: asked every frame, nothing made)
		const rotation = this.FollowRotation
			? this._rotation.Set( s[3]!, s[4]!, s[5]!, s[6]! )
			: this._rotation.Set( 0, 0, 0, 1 );
		const offset = rotation.RotateInto(
			this.Offset[0], this.Offset[1], this.Offset[2], this._offset,
		);

		this.Transform.Position.Set(
			s[0]! + offset.X,
			s[1]! + offset.Y,
			s[2]! + offset.Z,
		);
		this.Transform.Rotation.CopyFrom( rotation );
	}
}

/** @deprecated Use the C-prefixed component names. */
export {
	CFollower as Follower,
};
