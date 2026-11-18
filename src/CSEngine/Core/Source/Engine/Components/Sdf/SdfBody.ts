// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	ALL_LAYERS,
	SdfOp,
	SdfShape,
} from "@cse/sdf";
import { Component } from "../../Core/Component";
import {
	BlenderToLegacyRotation,
	BlenderToLegacyVector,
} from "../../Math/WorldBasis";

type ShapeParams = [number, number, number, number];

/**
 * Local axis sizes change basis; scalar shape parameters retain their order.
 */
function ReorientParams( shape: SdfShape, params: ShapeParams ): ShapeParams {
	return shape === SdfShape.Box || shape === SdfShape.RoundBox
		|| shape === SdfShape.Ellipsoid
		? [params[0], params[2], params[1], params[3]] : [...params];
}

/**
 * An entity drawn as a shape of the SDF world: a dynamic edit that follows
 * its transform every frame - a cube pushed around by the physics, a blob
 * shot at it - melting into what it touches where its mask has that layer
 * (the floor, with SmoothUnion: a fillet that slides along with it). Give
 * the entity a body of the same size for the physics.
 */
export class SdfBody extends Component {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const params = props["Params"] as ShapeParams | undefined;

		return params ? {
			...props,
			Params: ReorientParams(
				( props["Shape"] as SdfShape | undefined ) ?? SdfShape.RoundBox,
				params,
			),
		} : { ...props };
	}

	public Shape = SdfShape.RoundBox;

	/**
	 * Native local XYZ extents/radii for boxes and ellipsoids. Axial shapes
	 * use local Z; their scalar Params retain SdfShape's parameter order.
	 */
	public Params: [ number, number, number, number ] = [ 0.5, 0.5, 0.5, 0.08 ];

	public Op = SdfOp.SmoothUnion;

	/** The blend with what it meets. */
	public SmoothK = 0.3;

	public MaterialId = 0;

	public Layer = 1;

	public Mask = ALL_LAYERS;

	private _edit = 0;

	public override Start(): void {
		this.Show();
	}

	public override OnEnable(): void {
		this.Show();
	}

	public override Update(): void {
		if ( this._edit === 0 ) {
			return;
		}
		this.Engine.Sdf.UpdateDynamic( this._edit, {
			Position: BlenderToLegacyVector(
				this.Transform.Position.ToTuple(),
			),
			Rotation: BlenderToLegacyRotation(
				this.Transform.Rotation.ToTuple(),
			),
		} );
	}

	public override OnDisable(): void {
		this.Hide();
	}

	public override OnDestroy(): void {
		this.Hide();
	}

	private Show(): void {
		if ( this._edit !== 0 ) {
			return;
		}
		this._edit = this.Engine.Sdf.AddDynamic( {
			Shape: this.Shape,
			Op: this.Op,
			Position: BlenderToLegacyVector(
				this.Transform.Position.ToTuple(),
			),
			Rotation: BlenderToLegacyRotation(
				this.Transform.Rotation.ToTuple(),
			),
			Params: ReorientParams( this.Shape, this.Params ),
			SmoothK: this.SmoothK,
			MaterialId: this.MaterialId,
			Layer: this.Layer,
			Mask: this.Mask,
		} ).Id;
	}

	private Hide(): void {
		if ( this._edit !== 0 ) {
			this.Engine.Sdf.RemoveDynamic( this._edit );
			this._edit = 0;
		}
	}
}
