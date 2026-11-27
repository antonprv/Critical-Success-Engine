// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import {
	ALL_LAYERS,
	ESdfOp,
	ESdfShape,
} from "@cse/sdf";
import { CComponent } from "../../Core/Component";
import { ReorientSdfParams } from "../../Scenes/SdfSceneCoordinates";

/**
 * An entity drawn as a shape of the SDF world: a dynamic edit that follows
 * its transform every frame - a cube pushed around by the physics, a blob
 * shot at it - melting into what it touches where its mask has that layer
 * (the floor, with SmoothUnion: a fillet that slides along with it). Give
 * the entity a body of the same size for the physics.
 */
export class CSdfBody extends CComponent {
	public static ToNativeSceneProps(
		props: Readonly<Record<string, unknown>>,
	): Record<string, unknown> {
		const params = props["Params"] as CSdfBody["Params"] | undefined;

		return params ? {
			...props,
			Params: ReorientSdfParams(
				( props["Shape"] as ESdfShape | undefined ) ?? ESdfShape.RoundBox,
				params,
			),
		} : { ...props };
	}

	public Shape = ESdfShape.RoundBox;

	/**
	 * Native local XYZ extents/radii for boxes and ellipsoids. Axial shapes
	 * use local Z; their scalar Params retain ESdfShape's parameter order.
	 */
	public Params: [ number, number, number, number ] = [ 0.5, 0.5, 0.5, 0.08 ];

	public Op = ESdfOp.SmoothUnion;

	/** The blend with what it meets. */
	public SmoothK = 0.3;

	public MaterialId = 0;

	public Layer = 1;

	public Mask = ALL_LAYERS;

	private _edit = 0;

	public override Start(): void {
		this.ShowInternal();
	}

	public override OnEnable(): void {
		this.ShowInternal();
	}

	public override Update(): void {
		if ( this._edit === 0 ) {
			return;
		}
		this.Engine.Sdf.UpdateDynamicNative( this._edit, {
			Position: this.Transform.Position.ToTuple(),
			Rotation: this.Transform.Rotation.ToTuple(),
		} );
	}

	public override OnDisable(): void {
		this.HideInternal();
	}

	public override OnDestroy(): void {
		this.HideInternal();
	}

	private ShowInternal(): void {
		if ( this._edit !== 0 ) {
			return;
		}
		this._edit = this.Engine.Sdf.AddDynamicNative( {
			Shape: this.Shape,
			Op: this.Op,
			Position: this.Transform.Position.ToTuple(),
			Rotation: this.Transform.Rotation.ToTuple(),
			Params: this.Params,
			SmoothK: this.SmoothK,
			MaterialId: this.MaterialId,
			Layer: this.Layer,
			Mask: this.Mask,
		} );
	}

	private HideInternal(): void {
		if ( this._edit !== 0 ) {
			this.Engine.Sdf.RemoveDynamic( this._edit );
			this._edit = 0;
		}
	}
}

/** @deprecated Use the C-prefixed component names. */
export {
	CSdfBody as SdfBody,
};
