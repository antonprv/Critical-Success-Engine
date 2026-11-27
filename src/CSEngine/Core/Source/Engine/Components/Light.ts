// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { ERendMesh } from "../../Workers/Common/CommonEnums";
import type { FVec3Tuple } from "../Math/Vec3";
import { CMeshRenderer } from "./MeshRenderer";

/**
 * A point or spot light where its entity is, moving with it (a spot shines
 * along the entity's forward, local -Z), its colour `Color`, shown and
 * hidden as the entity is. Many of them are drawn with Forward+ (clustered
 * lights, CSRender's Auto lighting); few, with Forward.
 */
export class CLight extends CMeshRenderer {
	public Kind: "Point" | "Spot" = "Point";

	/** Candela (three.js's units). */
	public Intensity = 10;

	/** Where its light ends, metres (0: it fades with distance alone). */
	public Range = 10;

	/** A spot's half-angle, radians, and how soft its edge is (0..1). */
	public Angle = Math.PI / 6;

	public Penumbra = 0;

	public override Color: FVec3Tuple = [ 1, 1, 1 ];

	public override Awake(): void {
		this.Mesh = {
			shape: ERendMesh.Light,
			kind: this.Kind,
			intensity: this.Intensity,
			range: this.Range,
			...this.Kind === "Spot"
				? { angle: this.Angle, penumbra: this.Penumbra }
				: {},
		};
		super.Awake();
	}
}

/** @deprecated Use the C-prefixed component names. */
export {
	CLight as Light,
};
