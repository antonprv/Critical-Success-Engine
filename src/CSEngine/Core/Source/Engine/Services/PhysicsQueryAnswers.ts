// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { EPhysQueryType } from "../../Workers/Common/CommonEnums";
import type {
	FPhysicsQueryResult,
} from "../../Workers/Protocol/PhysicsGameLogicProtocol";
import { FVec3, type FVec3Tuple } from "../Math/Vec3";

/**
 * A sphere sweep's answer (SweepSphereInto), written into the same object every
 * time: nothing is made per ask. `Pending` until the answer is in.
 * Basis selects both input and output coordinates; new code uses Blender.
 */
export class FPhysicsSweepHit {
	public constructor(
		public readonly Basis: "blender" | "legacy" = "blender",
	) {
		this.Normal = Basis === "blender" ? FVec3.Up() : FVec3.LegacyUp();
	}

	public Pending = false;

	public Hit = false;

	/** Where the sphere's centre stops (the end of the sweep without a hit). */
	public readonly Position = new FVec3();

	public readonly Point = new FVec3();

	public readonly Normal: FVec3;

	public Distance = 0;

	/** Entity id of what was hit (0 = nothing, or the SDF world's surface). */
	public HitEntityId = 0;
}

/** Updates the caller-owned result of a sphere sweep. */
export function ReadSweepHit(
	into: FPhysicsSweepHit, r: Float64Array, a: number,
): void {
	into.Hit = r[a + 1] === 1;
	const legacy = into.Basis === "legacy";

	ReadVectorInto(
		into.Position,
		r,
		a + 2,
		legacy,
	);
	ReadVectorInto( into.Point, r, a + 5, legacy );
	ReadVectorInto( into.Normal, r, a + 8, legacy );
	into.Distance = r[a + 11]!;
	into.HitEntityId = r[a + 12]!;
	into.Pending = false;
}

function ReadVectorInto(
	into: FVec3, r: Float64Array, at: number, legacy: boolean,
): void {
	into.Set(
		r[at]!, legacy ? r[at + 1]! : r[at + 2] === 0 ? 0 : -r[at + 2]!,
		legacy ? r[at + 2]! : r[at + 1]!,
	);
}

export function ReadPhysicsQueryAnswer(
	type: EPhysQueryType,
	r: Float64Array,
	a: number,
	legacy: boolean,
): FPhysicsQueryResult {
	if ( type === EPhysQueryType.AwakeState ) {
		return { awake: r[a + 1] === 1 };
	}
	const hit = {
		hit: r[a + 1] === 1,
		position: ReadVector( r, a + 2, legacy ),
		point: ReadVector( r, a + 5, legacy ),
		normal: ReadVector( r, a + 8, legacy ),
		hitEntityId: r[a + 12]!,
	};

	return type === EPhysQueryType.SweepSphere
		? { ...hit, distance: r[a + 11]! }
		: hit;
}

function ReadVector(
	r: Float64Array, at: number, legacy: boolean,
): FVec3Tuple {
	return legacy ? [r[at]!, r[at + 1]!, r[at + 2]!]
		: [r[at]!, r[at + 2] === 0 ? 0 : -r[at + 2]!, r[at + 1]!];
}

/** @deprecated Use FPhysicsSweepHit. */
export { FPhysicsSweepHit as SweepHit };
