// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { LegacyToBlenderVector } from "@cse/core/Engine/Math/WorldBasis";
import type { FVec3Tuple } from "@cse/core/Engine/Math/Vec3";
import { Component } from "@cse/core/Engine/Core/Component";

/**
 * Carries its entity round a circle about the vertical axis through
 * `Center` (the lights of the Forward+ scene, each on its own circle).
 */
export class COrbit extends Component {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const center = props["Center"] as FVec3Tuple | undefined;

		return center
			? { ...props, Center: LegacyToBlenderVector( center ) }
			: { ...props };
	}

	public Center: [ number, number, number ] = [ 0, 0, 0 ];

	public Radius = 5;

	/** Radians per second (negative: the other way round). */
	public Speed = 0.5;

	/** Where on the circle it starts, radians. */
	public Phase = 0;

	public override Update( dt: number ): void {
		this.Phase += this.Speed * dt;
		this.Transform.Position.Set(
			this.Center[0] + Math.cos( this.Phase ) * this.Radius,
			this.Center[1] - Math.sin( this.Phase ) * this.Radius,
			this.Center[2],
		);
	}
}

/** @deprecated Use COrbit. */
export { COrbit as Orbit };
